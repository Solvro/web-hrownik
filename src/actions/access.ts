"use server";

import { and, eq, inArray, ne } from "drizzle-orm";
import { revalidatePath } from "next/cache";

import { db } from "@/db";
import {
  accessEvent,
  accessException,
  accessOperation,
  accessRule,
  accessTarget,
  externalAccount,
} from "@/db/schema/access";
import { member } from "@/db/schema/members";
import { project, team } from "@/db/schema/projects";
import { roleDefinition } from "@/db/schema/roles";
import { section } from "@/db/schema/sections";
import { canApplyOperation } from "@/lib/access/authorization";
import { operationKey } from "@/lib/access/catalog";
import type {
  BatchExecutionResult,
  ExecutedOperation,
} from "@/lib/access/executor";
import {
  executeBatch,
  refreshBatchStatus,
  toPlannedOperation,
} from "@/lib/access/executor";
import { computeExpectedAccessForMembers } from "@/lib/access/expected";
import { loadMemberFacts } from "@/lib/access/facts";
import { createOperationBatch } from "@/lib/access/operations";
import {
  isExecutable,
  planOperations,
  planUnknownAccountRemoval,
} from "@/lib/access/plan";
import { getAccessProvider } from "@/lib/access/providers/registry";
import type { AccessProvider } from "@/lib/access/providers/types";
import { runAccessScan } from "@/lib/access/scan";
import { loadPlanContext } from "@/lib/access/state";
import type {
  AccessProviderKey,
  AccessSubjectType,
  PlannedOperation,
} from "@/lib/access/types";
import { getCurrentMember } from "@/lib/current-member";
import type { MemberPermissions } from "@/lib/permissions";
import { can, getMemberPermissions } from "@/lib/permissions";
import type {
  AccessExceptionFormValues,
  AccessRuleFormValues,
  IgnoreExternalAccountValues,
  OperationIdentity,
  ParsedOperationIdentity,
} from "@/lib/schemas/access";
import {
  accessExceptionFormSchema,
  accessProviderOptions,
  accessRuleFormSchema,
  applyAccessActionsSchema,
  ignoreExternalAccountSchema,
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
    account:
      identity.accountId === null
        ? null
        : {
            accountId: identity.accountId,
            externalId: "",
            handle: null,
            displayName: null,
          },
    memberId: identity.memberId,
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
    const { context, rules } = await loadPlanContext(db, provider);
    const memberIds = [
      ...new Set(
        requested.flatMap(({ memberId }) =>
          memberId === null ? [] : [memberId],
        ),
      ),
    ];
    const facts = await loadMemberFacts(db, memberIds);
    const planned = planOperations({
      ...context,
      scope: "full",
      memberIds,
      before: [],
      after: computeExpectedAccessForMembers(facts, rules),
    });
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
        planned.push(removal);
      }
    }
    // Provider-specific discrepancies (e.g. GitHub repo permissions) carry
    // their own suggested operations.
    if (provider.listDiscrepancies !== undefined) {
      const discrepancies = await provider.listDiscrepancies({
        rules: rules.filter((rule) => rule.provider === key),
        targets: context.targets,
        accounts: context.accounts,
        memberships: context.memberships,
        exceptions: context.exceptions,
        now: context.now,
      });
      planned.push(...discrepancies.flatMap(({ operations }) => operations));
    }

    const byKey = new Map(
      planned.map((operation) => [operationKey(operation), operation]),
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
      accounts: context.accounts,
      existingMemberIds: new Set(facts.map((row) => row.memberId)),
    });
    result.executions.push(await executeBatch(batchId));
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
    where: eq(externalAccount.id, accountId),
  });
  if (account === undefined) {
    throw new Error("Nie znaleziono konta.");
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

/** Links an inventory account to a member (board, manually). */
export async function linkExternalAccount(accountId: string, memberId: string) {
  const permissions = await requireIntegrationsWrite();
  const account = await findAccount(accountId);
  const memberRow = await db.query.member.findFirst({
    where: eq(member.id, memberId),
  });
  if (memberRow === undefined) {
    throw new Error("Nie znaleziono członka.");
  }
  if (account.memberId === memberId) {
    return;
  }
  if (account.memberId !== null) {
    throw new Error(
      "To konto jest już powiązane z innym członkiem. Najpierw je odłącz.",
    );
  }
  const otherAccount = await db.query.externalAccount.findFirst({
    where: and(
      eq(externalAccount.provider, account.provider),
      eq(externalAccount.memberId, memberId),
      ne(externalAccount.id, accountId),
    ),
  });
  if (otherAccount !== undefined) {
    throw new Error("Ten członek ma już powiązane konto na tej platformie.");
  }

  await db.transaction(async (tx) => {
    await tx
      .update(externalAccount)
      .set({
        memberId,
        disposition: "linked",
        linkSource: "manual",
        ignoreReason: null,
      })
      .where(eq(externalAccount.id, accountId));
    await tx.insert(accessEvent).values({
      provider: account.provider,
      action: "link",
      externalAccountId: accountId,
      memberId,
      subjectSnapshot: {
        memberName: memberRow.fullName,
        account: accountSnapshot(account),
      },
      result: "ok",
      triggeredByMemberId: permissions.memberId,
    });
  });
  revalidateAccessViews();
}

export async function unlinkExternalAccount(accountId: string) {
  const permissions = await requireIntegrationsWrite();
  const account = await findAccount(accountId);
  if (account.memberId === null) {
    return;
  }
  const memberRow = await db.query.member.findFirst({
    where: eq(member.id, account.memberId),
  });
  await db.transaction(async (tx) => {
    await tx
      .update(externalAccount)
      .set({ memberId: null, disposition: "unmatched", linkSource: null })
      .where(eq(externalAccount.id, accountId));
    await tx.insert(accessEvent).values({
      provider: account.provider,
      action: "unlink",
      externalAccountId: accountId,
      memberId: account.memberId,
      subjectSnapshot: {
        memberName: memberRow?.fullName ?? null,
        account: accountSnapshot(account),
      },
      result: "ok",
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
  if (account.memberId !== null) {
    throw new Error("Nie można ignorować konta powiązanego z członkiem.");
  }
  await db.transaction(async (tx) => {
    await tx
      .update(externalAccount)
      .set({ disposition: "ignored", ignoreReason: reason })
      .where(eq(externalAccount.id, accountId));
    await tx.insert(accessEvent).values({
      provider: account.provider,
      action: "ignore",
      externalAccountId: accountId,
      subjectSnapshot: { memberName: null, account: accountSnapshot(account) },
      result: "ok",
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

  const [created] = await db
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
          : new Date(`${values.expiresAt}T23:59:59`),
      createdByMemberId: permissions.memberId,
    })
    .returning({ id: accessException.id });
  revalidateAccessViews();
  return { id: created.id };
}

export async function deleteAccessException(exceptionId: string) {
  await requireIntegrationsWrite();
  await db.delete(accessException).where(eq(accessException.id, exceptionId));
  revalidateAccessViews();
}

const subjectTables = {
  section: { table: section, id: section.id },
  role_definition: { table: roleDefinition, id: roleDefinition.id },
  team: { table: team, id: team.id },
  project: { table: project, id: project.id },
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

async function parseRule(input: AccessRuleFormValues) {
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
  await assertSubjectExists(rule.subjectType, rule.subjectId);
  return rule;
}

/** Rules may reference targets not scanned yet; the catalogue needs a row for delegation settings. */
async function ensureTarget(rule: Awaited<ReturnType<typeof parseRule>>) {
  await db
    .insert(accessTarget)
    .values({
      provider: rule.provider,
      kind: rule.targetKind,
      externalId: rule.targetId,
      label: rule.targetLabel ?? rule.targetId,
    })
    .onConflictDoNothing();
}

export async function createAccessRule(input: AccessRuleFormValues) {
  const permissions = await requireIntegrationsWrite();
  const rule = await parseRule(input);
  const [created] = await db
    .insert(accessRule)
    .values({ ...rule, createdByMemberId: permissions.memberId })
    .returning({ id: accessRule.id });
  await ensureTarget(rule);
  revalidateAccessViews();
  return { id: created.id };
}

export async function updateAccessRule(
  ruleId: string,
  input: AccessRuleFormValues,
) {
  await requireIntegrationsWrite();
  const rule = await parseRule(input);
  const updatedRows = await db
    .update(accessRule)
    .set(rule)
    .where(eq(accessRule.id, ruleId))
    .returning({ id: accessRule.id });
  if (updatedRows.length === 0) {
    throw new Error("Nie znaleziono reguły.");
  }
  await ensureTarget(rule);
  revalidateAccessViews();
}

export async function deleteAccessRule(ruleId: string) {
  await requireIntegrationsWrite();
  await db.delete(accessRule).where(eq(accessRule.id, ruleId));
  revalidateAccessViews();
}

/** „Nie deleguj": keeps a target under the board even if all its rules point at one project. */
export async function setTargetDelegation(targetId: string, disabled: boolean) {
  await requireIntegrationsWrite();
  const updatedRows = await db
    .update(accessTarget)
    .set({ delegationDisabled: disabled })
    .where(eq(accessTarget.id, targetId))
    .returning({ id: accessTarget.id });
  if (updatedRows.length === 0) {
    throw new Error("Nie znaleziono celu.");
  }
  revalidateAccessViews();
}

async function findOperation(operationId: string) {
  const operation = await db.query.accessOperation.findFirst({
    where: eq(accessOperation.id, operationId),
  });
  if (operation === undefined) {
    throw new Error("Nie znaleziono operacji.");
  }
  return operation;
}

/** Retries a failed operation now, if it is still needed. */
export async function retryOperation(
  operationId: string,
): Promise<ExecutedOperation | null> {
  const permissions = await requirePermissions();
  const operation = await findOperation(operationId);
  if (!canApplyOperation(permissions, toPlannedOperation(operation))) {
    throw new Error("Brak uprawnień do ponowienia tej operacji.");
  }
  const resetRows = await db
    .update(accessOperation)
    .set({ status: "pending", nextAttemptAt: null, updatedAt: new Date() })
    .where(
      and(
        eq(accessOperation.id, operationId),
        inArray(accessOperation.status, ["failed", "pending"]),
      ),
    )
    .returning({ id: accessOperation.id });
  if (resetRows.length === 0) {
    throw new Error("Tej operacji nie można ponowić.");
  }
  const execution = await executeBatch(operation.batchId, {
    operationIds: [operationId],
    recheck: true,
    triggeredByMemberId: permissions.memberId,
  });
  revalidateAccessViews();
  return execution.operations.find(({ id }) => id === operationId) ?? null;
}

export async function cancelOperation(operationId: string) {
  const permissions = await requirePermissions();
  const operation = await findOperation(operationId);
  if (!canApplyOperation(permissions, toPlannedOperation(operation))) {
    throw new Error("Brak uprawnień do anulowania tej operacji.");
  }
  const cancelledRows = await db
    .update(accessOperation)
    .set({ status: "cancelled", nextAttemptAt: null, updatedAt: new Date() })
    .where(
      and(
        eq(accessOperation.id, operationId),
        inArray(accessOperation.status, ["failed", "pending"]),
      ),
    )
    .returning({ id: accessOperation.id });
  if (cancelledRows.length === 0) {
    throw new Error("Tej operacji nie można już anulować.");
  }
  await refreshBatchStatus(operation.batchId);
  revalidateAccessViews();
}
