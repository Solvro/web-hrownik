"use server";

import { and, eq, inArray, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";

import type { Transaction } from "@/db";
import { db } from "@/db";
import {
  accessException,
  accessOperation,
  accessTarget,
  externalAccount,
} from "@/db/schema/access";
import { projectRepository } from "@/db/schema/github";
import { member } from "@/db/schema/members";
import { project, team } from "@/db/schema/projects";
import { roleDefinition } from "@/db/schema/roles";
import { section } from "@/db/schema/sections";
import { linkAccountToMember } from "@/lib/access/accounts";
import { recordAccessEvent } from "@/lib/access/audit";
import { canApplyOperation } from "@/lib/access/authorization";
import { linkAccounts } from "@/lib/access/bulk-account-links";
import {
  ROOT_TARGET_KIND,
  keyOfOperation,
  operationKey,
} from "@/lib/access/catalog";
import { OPERATION_KIND_LABELS } from "@/lib/access/describe";
import { loadProviderDiscrepancies } from "@/lib/access/discrepancies";
import { exceptionExpiry } from "@/lib/access/exceptions";
import type {
  BatchExecutionResult,
  ExecutedOperation,
} from "@/lib/access/executor";
import {
  executeBatch,
  findCurrentOperation,
  toPlannedOperation,
  updateBatchStatus,
} from "@/lib/access/executor";
import { computeExpectedAccessForMembers } from "@/lib/access/expected";
import { loadMemberFacts } from "@/lib/access/facts";
import type {
  AccessApprovals,
  AccessMutation,
  AccessPreview,
  CommitResult,
} from "@/lib/access/operations";
import {
  commitWithAccessChanges,
  createOperationBatch,
  previewAccessChanges,
} from "@/lib/access/operations";
import {
  computeFindings,
  isExecutable,
  planUnknownAccountRemoval,
} from "@/lib/access/plan";
import { findRepoMismatch } from "@/lib/access/providers/github-repos";
import { getAccessProvider } from "@/lib/access/providers/registry";
import type { AccessProvider } from "@/lib/access/providers/types";
import type { AccessRuleValues } from "@/lib/access/rules";
import {
  deleteAccessRuleRow,
  insertAccessRule,
  setTargetDelegationRow,
  updateAccessRuleRow,
} from "@/lib/access/rules";
import { runAccessScan } from "@/lib/access/scan";
import { loadPlanContext, loadProviderSnapshot } from "@/lib/access/state";
import type {
  AccessProviderKey,
  AccessSubjectType,
  PlannedOperation,
} from "@/lib/access/types";
import { getCurrentMember } from "@/lib/current-member";
import { OperationError } from "@/lib/operation-error";
import type { MemberPermissions } from "@/lib/permissions";
import { can, getMemberPermissions } from "@/lib/permissions";
import {
  assertCanLinkAccounts,
  assertNotHigherMember,
  withRoleHierarchy,
} from "@/lib/roles/hierarchy";
import type {
  AccessExceptionFormValues,
  AccessRuleFormValues,
  AccountLinkInput,
  BulkAccountLinkFormValues,
  BulkAccountLinkProvider,
  IgnoreExternalAccountValues,
  KeepRepoPermissionValues,
  OperationIdentity,
  ParsedOperationIdentity,
} from "@/lib/schemas/access";
import {
  accessApprovalsSchema,
  accessExceptionFormSchema,
  accessIdSchema,
  accessProviderOptions,
  accessRuleFormSchema,
  accountLinkInputSchema,
  applyAccessActionsSchema,
  bulkAccountLinkProviderSchema,
  bulkAccountLinksSchema,
  ignoreExternalAccountSchema,
  keepRepoPermissionSchema,
} from "@/lib/schemas/access";
import { emptyToNull } from "@/lib/utils";

const BOARD_ONLY_MESSAGE = "Tylko zarząd może zarządzać integracjami.";

async function requirePermissions(): Promise<MemberPermissions> {
  const currentMember = await getCurrentMember();
  if (currentMember === null) {
    throw new Error("Unauthorized");
  }
  return getMemberPermissions(currentMember.id);
}

async function requireIntegrationsWrite(): Promise<MemberPermissions> {
  const permissions = await requirePermissions();
  if (!can(permissions, "integrations", "write")) {
    throw new Error(BOARD_ONLY_MESSAGE);
  }
  return permissions;
}

function requireConfiguredProvider(key: AccessProviderKey): AccessProvider {
  const provider = getAccessProvider(key);
  if (provider?.isConfigured() !== true) {
    throw new Error("Ta integracja nie jest skonfigurowana.");
  }
  return provider;
}

// Access state shows up on many pages (dashboard, members, profile, settings).
function revalidateAccessViews() {
  revalidatePath("/", "layout");
}

export interface ApplyAccessActionsResult {
  executions: BatchExecutionResult[];
  /** Operations not applied: no longer valid, not allowed or not executable. */
  rejected: {
    operation: ParsedOperationIdentity;
    reason: "stale" | "unauthorized" | "precondition";
  }[];
}

function identityKey(identity: ParsedOperationIdentity) {
  return operationKey({
    kind: identity.kind,
    target: {
      provider: identity.provider,
      kind: identity.targetKind,
      id: identity.targetId,
    },
    accountId: identity.accountId,
    memberId: identity.memberId,
    level: identity.level,
    grantee:
      identity.grantee === null
        ? null
        : {
            provider: identity.provider,
            kind: identity.grantee.kind,
            id: identity.grantee.id,
          },
  });
}

/** Everything currently suggested for the requested members and accounts. */
async function suggestedOperations(
  provider: AccessProvider,
  requested: readonly ParsedOperationIdentity[],
) {
  const { context, rules } = await loadPlanContext(db, provider);
  const memberIds = [
    ...new Set(
      requested.flatMap(({ memberId }) =>
        memberId === null ? [] : [memberId],
      ),
    ),
  ];
  const facts = await loadMemberFacts(db, memberIds);
  const operations = computeFindings({
    ...context,
    scope: "full",
    memberIds,
    before: [],
    after: computeExpectedAccessForMembers(facts, rules),
  }).flatMap(({ operation, alternatives }) =>
    operation === null ? alternatives : [operation, ...alternatives],
  );
  for (const identity of requested) {
    if (identity.memberId !== null || identity.accountId === null) {
      continue;
    }
    const account = context.accounts.find(
      ({ id }) => id === identity.accountId,
    );
    const removal =
      account?.memberId === null
        ? planUnknownAccountRemoval(context, account)
        : null;
    if (removal !== null) {
      operations.push(removal);
    }
  }
  // Provider-specific discrepancies (e.g. GitHub repo permissions) carry
  // their own suggested operations.
  const providerDiscrepancies = await loadProviderDiscrepancies(
    provider,
    context,
    rules,
  );
  operations.push(
    ...providerDiscrepancies.flatMap((discrepancy) => discrepancy.operations),
  );
  return { operations, facts, accounts: context.accounts };
}

/**
 * Applies operations suggested by discrepancy views. Each one is re-planned
 * against the current state and authorized again; operations that no
 * longer apply are rejected instead of executed.
 */
export async function applyAccessActions(
  input: OperationIdentity[],
): Promise<ApplyAccessActionsResult> {
  const permissions = await requirePermissions();
  if (
    !can(permissions, "integrations", "write") &&
    permissions.leadProjectIds.length === 0
  ) {
    throw new Error("Brak uprawnień do zmiany dostępów.");
  }
  const identities = applyAccessActionsSchema.parse(input);

  const result: ApplyAccessActionsResult = { executions: [], rejected: [] };
  for (const key of accessProviderOptions) {
    const requested = identities.filter(
      (identity) => identity.provider === key,
    );
    if (requested.length === 0) {
      continue;
    }
    const provider = requireConfiguredProvider(key);
    const { operations, facts, accounts } = await suggestedOperations(
      provider,
      requested,
    );
    const byKey = new Map(
      operations.map((operation) => [keyOfOperation(operation), operation]),
    );
    const applicable: PlannedOperation[] = [];
    for (const identity of requested) {
      const operation = byKey.get(identityKey(identity));
      if (operation === undefined) {
        result.rejected.push({ operation: identity, reason: "stale" });
      } else if (!isExecutable(operation)) {
        result.rejected.push({ operation: identity, reason: "precondition" });
      } else if (canApplyOperation(permissions, operation)) {
        applicable.push(operation);
      } else {
        result.rejected.push({ operation: identity, reason: "unauthorized" });
      }
    }
    if (applicable.length === 0) {
      continue;
    }

    const batchId = await createOperationBatch(db, {
      provider: key,
      origin: "access.correction",
      createdByMemberId: permissions.memberId,
      operations: applicable,
      memberNames: new Map(facts.map((row) => [row.memberId, row.fullName])),
      accounts,
      existingMemberIds: new Set(facts.map((row) => row.memberId)),
    });
    result.executions.push(await executeBatch(batchId, { interactive: true }));
  }

  revalidateAccessViews();
  return result;
}

/** „Skanuj teraz": refreshes the stored state of one platform. */
export async function runScanNow(providerKey: AccessProviderKey) {
  const permissions = await requireIntegrationsWrite();
  const provider = requireConfiguredProvider(providerKey);
  const outcome = await runAccessScan(provider, {
    triggeredByMemberId: permissions.memberId,
  });
  revalidateAccessViews();
  if (outcome.status === "skipped") {
    throw new Error(
      "Trwa inny skan albo wykonywanie operacji. Spróbuj ponownie za chwilę.",
    );
  }
  if (outcome.status === "failed") {
    throw new Error(
      "Skan nie powiódł się. Poprzedni stan dostępów został zachowany.",
    );
  }
  return { scanId: outcome.scanId, stats: outcome.stats };
}

async function findAccount(accountId: string) {
  const account = await db.query.externalAccount.findFirst({
    where: eq(externalAccount.id, accessIdSchema.parse(accountId)),
  });
  if (account === undefined) {
    throw new OperationError("not_found", "Nie znaleziono konta.");
  }
  return account;
}

function accountSnapshot(account: typeof externalAccount.$inferSelect) {
  return {
    accountId: account.id,
    externalId: account.externalId,
    handle: account.handle,
    displayName: account.displayName,
  };
}

/**
 * Links an unknown inventory account to a member who has no account on
 * that platform yet. Changing a member's account goes through
 * {@link previewAccountLink} / {@link commitAccountLink}.
 */
export async function linkExternalAccount(accountId: string, memberId: string) {
  const permissions = await requireIntegrationsWrite();
  const parsedMemberId = accessIdSchema.parse(memberId);
  const account = await findAccount(accountId);
  await withRoleHierarchy(permissions.memberId, async (tx) => {
    await assertCanLinkAccounts(tx, permissions.memberId, parsedMemberId);
    const otherAccount = await tx.query.externalAccount.findFirst({
      where: and(
        eq(externalAccount.provider, account.provider),
        eq(externalAccount.memberId, parsedMemberId),
      ),
    });
    if (otherAccount !== undefined && otherAccount.id !== account.id) {
      throw new OperationError(
        "conflict",
        "Ten członek ma już powiązane konto na tej platformie.",
      );
    }
    await linkAccountToMember(
      tx,
      { accountId: account.id },
      parsedMemberId,
      permissions.memberId,
    );
  });
  revalidateAccessViews();
}

function linkMutation(
  input: AccountLinkInput,
  memberId: string,
  actorMemberId: string,
) {
  const parsedInput = accountLinkInputSchema.parse(input);
  const parsedMemberId = accessIdSchema.parse(memberId);
  return {
    mutate: async (tx: Transaction) => {
      await assertCanLinkAccounts(tx, actorMemberId, parsedMemberId);
      return linkAccountToMember(
        tx,
        parsedInput,
        parsedMemberId,
        actorMemberId,
      );
    },
    memberIds: [parsedMemberId],
  };
}

/** Diff of linking (or swapping) a member's account: old-account cleanup and new-account grants. */
export async function previewAccountLink(
  input: AccountLinkInput,
  memberId: string,
): Promise<AccessPreview> {
  const permissions = await requireIntegrationsWrite();
  const { mutate, memberIds } = linkMutation(
    input,
    memberId,
    permissions.memberId,
  );
  return previewAccessChanges(mutate, { memberIds, permissions });
}

export async function commitAccountLink(
  input: AccountLinkInput,
  memberId: string,
  approved: AccessApprovals,
) {
  const permissions = await requireIntegrationsWrite();
  const { mutate, memberIds } = linkMutation(
    input,
    memberId,
    permissions.memberId,
  );
  const { executions } = await commitWithAccessChanges(mutate, {
    memberIds,
    permissions,
    approved: accessApprovalsSchema.parse(approved),
    origin: "account.link",
  });
  revalidateAccessViews();
  return { executions };
}

function bulkAccountLinkMutation(
  provider: BulkAccountLinkProvider,
  input: BulkAccountLinkFormValues,
  actorMemberId: string,
) {
  const parsedProvider = bulkAccountLinkProviderSchema.parse(provider);
  const { links } = bulkAccountLinksSchema.parse(input);
  const selected = links.filter(({ memberId }) => memberId !== "");
  const memberIds = selected.map(({ memberId }) => memberId);
  return {
    mutate: async (tx: Transaction) => {
      await assertCanLinkAccounts(tx, actorMemberId, ...memberIds);
      return linkAccounts(tx, parsedProvider, selected, actorMemberId);
    },
    memberIds,
  };
}

export async function previewBulkAccountLinks(
  provider: BulkAccountLinkProvider,
  input: BulkAccountLinkFormValues,
): Promise<AccessPreview> {
  const permissions = await requireIntegrationsWrite();
  const { mutate, memberIds } = bulkAccountLinkMutation(
    provider,
    input,
    permissions.memberId,
  );
  return previewAccessChanges(mutate, { memberIds, permissions });
}

export async function commitBulkAccountLinks(
  provider: BulkAccountLinkProvider,
  input: BulkAccountLinkFormValues,
  approved: AccessApprovals,
) {
  const permissions = await requireIntegrationsWrite();
  const { mutate, memberIds } = bulkAccountLinkMutation(
    provider,
    input,
    permissions.memberId,
  );
  const { executions } = await commitWithAccessChanges(mutate, {
    memberIds,
    permissions,
    approved: accessApprovalsSchema.parse(approved),
    origin: "account.link",
  });
  revalidateAccessViews();
  return { executions };
}

export async function unlinkExternalAccount(accountId: string) {
  const permissions = await requireIntegrationsWrite();
  const { id } = await findAccount(accountId);
  await withRoleHierarchy(permissions.memberId, async (tx) => {
    // Read here: the account may have moved to another member meanwhile.
    const account = await tx.query.externalAccount.findFirst({
      where: eq(externalAccount.id, id),
    });
    const memberId = account?.memberId;
    if (account === undefined || memberId === undefined || memberId === null) {
      return;
    }
    await assertNotHigherMember(tx, permissions.memberId, memberId);
    const memberRow = await tx.query.member.findFirst({
      where: eq(member.id, memberId),
    });
    await tx
      .update(externalAccount)
      .set({ memberId: null, disposition: "unmatched", linkSource: null })
      .where(eq(externalAccount.id, account.id));
    await recordAccessEvent(tx, {
      provider: account.provider,
      action: "unlink",
      externalAccountId: account.id,
      memberId,
      subjectSnapshot: {
        memberName: memberRow?.fullName ?? null,
        account: accountSnapshot(account),
      },
      triggeredByMemberId: permissions.memberId,
    });
  });
  revalidateAccessViews();
}

/** Marks an unlinked account as known and fine (bot, organization account, guest). */
export async function ignoreExternalAccount(
  accountId: string,
  input: IgnoreExternalAccountValues,
) {
  const permissions = await requireIntegrationsWrite();
  const { reason } = ignoreExternalAccountSchema.parse(input);
  const account = await findAccount(accountId);
  if (account.provider === "discord") {
    throw new Error(
      "Dla kont Discorda dodaj wyjątek zamiast ignorowania konta.",
    );
  }
  if (account.memberId !== null) {
    throw new Error("Nie można ignorować konta powiązanego z członkiem.");
  }
  await db.transaction(async (tx) => {
    await tx
      .update(externalAccount)
      .set({ disposition: "ignored", ignoreReason: reason })
      .where(eq(externalAccount.id, account.id));
    await recordAccessEvent(tx, {
      provider: account.provider,
      action: "ignore",
      externalAccountId: account.id,
      subjectSnapshot: { memberName: null, account: accountSnapshot(account) },
      detail: reason,
      triggeredByMemberId: permissions.memberId,
    });
  });
  revalidateAccessViews();
}

export async function createAccessException(input: AccessExceptionFormValues) {
  const permissions = await requireIntegrationsWrite();
  const values = accessExceptionFormSchema.parse(input);
  const externalAccountId = emptyToNull(values.externalAccountId);
  const memberId = emptyToNull(values.memberId);

  if (externalAccountId !== null) {
    const account = await findAccount(externalAccountId);
    if (account.provider !== values.provider) {
      throw new Error("To konto należy do innej platformy.");
    }
  }
  if (
    memberId !== null &&
    (await db.query.member.findFirst({ where: eq(member.id, memberId) })) ===
      undefined
  ) {
    throw new Error("Nie znaleziono członka.");
  }

  const id = await db.transaction(async (tx) => {
    const [created] = await tx
      .insert(accessException)
      .values({
        provider: values.provider,
        externalAccountId,
        memberId,
        targetKind: values.targetKind,
        targetId: values.targetId,
        kind: values.kind,
        reason: values.reason,
        expiresAt:
          values.expiresAt === undefined || values.expiresAt === ""
            ? null
            : exceptionExpiry(values.expiresAt),
        createdByMemberId: permissions.memberId,
      })
      .returning({ id: accessException.id });
    await recordAccessEvent(tx, {
      provider: values.provider,
      action: "exception.create",
      targetKind: values.targetKind,
      targetId: values.targetId,
      externalAccountId,
      memberId,
      subjectSnapshot: { memberName: null, account: null },
      detail: `${values.kind}: ${values.reason}`,
      triggeredByMemberId: permissions.memberId,
    });
    return created.id;
  });
  revalidateAccessViews();
  return { id };
}

/** „Zostaw": stops suggesting a change of a GitHub team's repository permission. */
export async function keepRepoPermission(input: KeepRepoPermissionValues) {
  const permissions = await requireIntegrationsWrite();
  const { teamId, repoId, actual, expected, reason } =
    keepRepoPermissionSchema.parse(input);
  const [teamTarget, repository] = await Promise.all([
    db.query.accessTarget.findFirst({
      where: and(
        eq(accessTarget.provider, "github"),
        eq(accessTarget.kind, "github_team"),
        eq(accessTarget.externalId, teamId),
      ),
    }),
    db.query.projectRepository.findFirst({
      where: eq(projectRepository.githubRepoId, repoId),
    }),
  ]);
  if (teamTarget === undefined || repository === undefined) {
    throw new OperationError(
      "not_found",
      "Nie znaleziono zespołu lub repozytorium.",
    );
  }
  const { targets } = await loadProviderSnapshot(db, "github");
  const mismatch = await findRepoMismatch(targets, teamId, repoId);
  if (mismatch?.own !== actual || mismatch.permission !== expected) {
    throw new OperationError(
      "conflict",
      "Coś się zmieniło w międzyczasie. Odśwież stronę.",
    );
  }
  const kept = {
    keptLevel: actual,
    expectedLevel: expected,
    reason,
    createdByMemberId: permissions.memberId,
  };
  await db.transaction(async (tx) => {
    await tx
      .insert(accessException)
      .values({
        provider: "github",
        granteeTargetId: teamId,
        targetKind: "github_repo",
        targetId: repoId,
        kind: "keep",
        ...kept,
      })
      // A second click, or keeping a newer state, updates the one row.
      .onConflictDoUpdate({
        target: [
          accessException.provider,
          accessException.granteeTargetId,
          accessException.targetKind,
          accessException.targetId,
        ],
        targetWhere: sql`${accessException.kind} = 'keep'`,
        set: kept,
      });
    await recordAccessEvent(tx, {
      provider: "github",
      action: "exception.create",
      targetKind: "github_repo",
      targetId: repoId,
      subjectSnapshot: { memberName: null, account: null },
      detail: `keep, zespół ${teamTarget.label}: ${reason}`,
      triggeredByMemberId: permissions.memberId,
    });
  });
  revalidateAccessViews();
}

export async function deleteAccessException(exceptionId: string) {
  const permissions = await requireIntegrationsWrite();
  await db.transaction(async (tx) => {
    const deleted = await tx
      .delete(accessException)
      .where(eq(accessException.id, accessIdSchema.parse(exceptionId)))
      .returning();
    for (const row of deleted) {
      await recordAccessEvent(tx, {
        provider: row.provider,
        action: "exception.delete",
        targetKind: row.targetKind,
        targetId: row.targetId,
        externalAccountId: row.externalAccountId,
        memberId: row.memberId,
        subjectSnapshot: { memberName: null, account: null },
        detail: `${row.kind}: ${row.reason}`,
        triggeredByMemberId: permissions.memberId,
      });
    }
  });
  revalidateAccessViews();
}

const subjectTables = {
  section: { table: section, id: section.id },
  role_definition: { table: roleDefinition, id: roleDefinition.id },
  team: { table: team, id: team.id },
  project: { table: project, id: project.id },
  project_leads: { table: project, id: project.id },
} as const;

async function assertSubjectExists(
  subjectType: AccessSubjectType,
  subjectId: string | null,
) {
  if (subjectType === "member_status" || subjectId === null) {
    return;
  }
  const { table, id } = subjectTables[subjectType];
  const existing = await db
    .select({ id })
    .from(table)
    .where(eq(id, subjectId))
    .limit(1);
  if (existing.length === 0) {
    throw new Error(
      "Nie znaleziono wybranej sekcji, roli, zespołu lub projektu.",
    );
  }
}

async function parseRule(
  input: AccessRuleFormValues,
): Promise<AccessRuleValues> {
  const values = accessRuleFormSchema.parse(input);
  const isStatusRule = values.subjectType === "member_status";
  const rule = {
    provider: values.provider,
    subjectType: values.subjectType,
    subjectId: isStatusRule ? null : emptyToNull(values.subjectId),
    statuses: isStatusRule ? values.statuses : null,
    targetKind: values.targetKind,
    targetId: values.targetId,
    targetLabel: emptyToNull(values.targetLabel),
    accessLevel: emptyToNull(values.accessLevel),
  };
  // The guild/org a rule points at must be the configured one.
  if (rule.targetKind === ROOT_TARGET_KIND[rule.provider]) {
    const root = getAccessProvider(rule.provider)?.getRootTarget() ?? null;
    if (root === null) {
      throw new Error("Ta integracja nie jest skonfigurowana.");
    }
    if (root.id !== rule.targetId) {
      throw new Error(
        "Reguła musi wskazywać serwer lub organizację skonfigurowaną w HRowniku.",
      );
    }
  }
  await assertSubjectExists(rule.subjectType, rule.subjectId);
  return rule;
}

/**
 * Rule and delegation changes can affect anyone, so their previews compare
 * every member. Without approvals the change only applies in HRownik.
 */
async function previewForEveryone(
  mutate: AccessMutation<unknown>,
  permissions: MemberPermissions,
) {
  return previewAccessChanges(mutate, { memberIds: "all", permissions });
}

async function commitForEveryone<T>(
  mutate: AccessMutation<T>,
  permissions: MemberPermissions,
  approved: AccessApprovals,
  origin: string,
): Promise<CommitResult<T>> {
  const committed = await commitWithAccessChanges(mutate, {
    memberIds: "all",
    permissions,
    approved: accessApprovalsSchema.parse(approved),
    origin,
  });
  revalidateAccessViews();
  return committed;
}

export async function previewCreateAccessRule(input: AccessRuleFormValues) {
  const permissions = await requireIntegrationsWrite();
  const rule = await parseRule(input);
  return previewForEveryone(
    async (tx) => insertAccessRule(tx, rule, permissions.memberId),
    permissions,
  );
}

export async function createAccessRule(
  input: AccessRuleFormValues,
  approved: AccessApprovals = {},
) {
  const permissions = await requireIntegrationsWrite();
  const rule = await parseRule(input);
  const { result: id, executions } = await commitForEveryone(
    async (tx) => insertAccessRule(tx, rule, permissions.memberId),
    permissions,
    approved,
    "rule.create",
  );
  return { id, executions };
}

export async function previewUpdateAccessRule(
  ruleId: string,
  input: AccessRuleFormValues,
) {
  const permissions = await requireIntegrationsWrite();
  const id = accessIdSchema.parse(ruleId);
  const rule = await parseRule(input);
  return previewForEveryone(
    async (tx) => updateAccessRuleRow(tx, id, rule, permissions.memberId),
    permissions,
  );
}

export async function updateAccessRule(
  ruleId: string,
  input: AccessRuleFormValues,
  approved: AccessApprovals = {},
) {
  const permissions = await requireIntegrationsWrite();
  const id = accessIdSchema.parse(ruleId);
  const rule = await parseRule(input);
  const { executions } = await commitForEveryone(
    async (tx) => updateAccessRuleRow(tx, id, rule, permissions.memberId),
    permissions,
    approved,
    "rule.update",
  );
  return { executions };
}

export async function previewDeleteAccessRule(ruleId: string) {
  const permissions = await requireIntegrationsWrite();
  const id = accessIdSchema.parse(ruleId);
  return previewForEveryone(
    async (tx) => deleteAccessRuleRow(tx, id, permissions.memberId),
    permissions,
  );
}

export async function deleteAccessRule(
  ruleId: string,
  approved: AccessApprovals = {},
) {
  const permissions = await requireIntegrationsWrite();
  const id = accessIdSchema.parse(ruleId);
  const { executions } = await commitForEveryone(
    async (tx) => deleteAccessRuleRow(tx, id, permissions.memberId),
    permissions,
    approved,
    "rule.delete",
  );
  return { executions };
}

export async function previewTargetDelegation(
  targetId: string,
  disabled: boolean,
) {
  const permissions = await requireIntegrationsWrite();
  const id = accessIdSchema.parse(targetId);
  return previewForEveryone(
    async (tx) =>
      setTargetDelegationRow(tx, id, disabled, permissions.memberId),
    permissions,
  );
}

/** „Nie deleguj": keeps a target with the board even if all its rules point at one project. */
export async function setTargetDelegation(
  targetId: string,
  disabled: boolean,
  approved: AccessApprovals = {},
) {
  const permissions = await requireIntegrationsWrite();
  const id = accessIdSchema.parse(targetId);
  const { executions } = await commitForEveryone(
    async (tx) =>
      setTargetDelegationRow(tx, id, disabled, permissions.memberId),
    permissions,
    approved,
    "target.delegation",
  );
  return { executions };
}

async function findOperation(operationId: string) {
  const operation = await db.query.accessOperation.findFirst({
    where: eq(accessOperation.id, accessIdSchema.parse(operationId)),
  });
  if (operation === undefined) {
    throw new Error("Nie znaleziono operacji.");
  }
  return operation;
}

/**
 * Authorizes against the operation as it would be planned now (delegation
 * may have changed since it was approved), falling back to the stored one
 * when it's no longer planned.
 */
async function canActOnOperation(
  permissions: MemberPermissions,
  operation: typeof accessOperation.$inferSelect,
): Promise<boolean> {
  const provider = getAccessProvider(operation.provider);
  const current =
    provider === null ? null : await findCurrentOperation(provider, operation);
  return canApplyOperation(
    permissions,
    current ?? toPlannedOperation(operation),
  );
}

/** Retries a failed operation now, if it is still needed. */
export async function retryOperation(
  operationId: string,
): Promise<ExecutedOperation | null> {
  const permissions = await requirePermissions();
  const operation = await findOperation(operationId);
  if (!(await canActOnOperation(permissions, operation))) {
    throw new Error("Brak uprawnień do ponowienia tej operacji.");
  }
  const reset = await db
    .update(accessOperation)
    .set({ status: "pending", nextAttemptAt: null, updatedAt: new Date() })
    .where(
      and(
        eq(accessOperation.id, operation.id),
        inArray(accessOperation.status, ["failed", "pending"]),
      ),
    )
    .returning({ id: accessOperation.id });
  if (reset.length === 0) {
    throw new Error("Tej operacji nie można ponowić.");
  }
  const execution = await executeBatch(operation.batchId, {
    operationIds: [operation.id],
    recheck: true,
    interactive: true,
    triggeredByMemberId: permissions.memberId,
  });
  revalidateAccessViews();
  return execution.operations.find(({ id }) => id === operation.id) ?? null;
}

export async function cancelOperation(operationId: string) {
  const permissions = await requirePermissions();
  const operation = await findOperation(operationId);
  if (!(await canActOnOperation(permissions, operation))) {
    throw new Error("Brak uprawnień do anulowania tej operacji.");
  }
  await db.transaction(async (tx) => {
    const cancelled = await tx
      .update(accessOperation)
      .set({ status: "cancelled", nextAttemptAt: null, updatedAt: new Date() })
      .where(
        and(
          eq(accessOperation.id, operation.id),
          inArray(accessOperation.status, ["failed", "pending"]),
        ),
      )
      .returning({ id: accessOperation.id });
    if (cancelled.length === 0) {
      throw new Error("Tej operacji nie można już anulować.");
    }
    await recordAccessEvent(tx, {
      provider: operation.provider,
      action: "operation.cancel",
      targetKind: operation.targetKind,
      targetId: operation.targetId,
      externalAccountId: operation.externalAccountId,
      memberId: operation.memberId,
      operationId: operation.id,
      subjectSnapshot: {
        memberName: operation.payload.memberName,
        account: operation.accountSnapshot,
      },
      detail: `Anulowano operację „${OPERATION_KIND_LABELS[operation.kind]}”. Nie będzie ponawiana.`,
      triggeredByMemberId: permissions.memberId,
    });
  });
  await updateBatchStatus(operation.batchId);
  revalidateAccessViews();
}
