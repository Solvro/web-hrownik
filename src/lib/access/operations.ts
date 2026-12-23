import { TransactionRollbackError, inArray } from "drizzle-orm";
import type { PgTransactionConfig } from "drizzle-orm/pg-core";

import type { DatabaseExecutor, Transaction } from "@/db";
import { db } from "@/db";
import {
  accessOperation,
  accessOperationBatch,
  externalAccount,
} from "@/db/schema/access";
import { OperationError } from "@/lib/operation-error";
import type { MemberPermissions } from "@/lib/permissions";
import { publishedDataChanged } from "@/lib/publishing/triggers";
import { guardRoleHierarchy, withRoleHierarchy } from "@/lib/roles/hierarchy";

import { canApplyOperation } from "./authorization";
import { targetKey } from "./catalog";
import type { BatchExecutionResult } from "./executor";
import { executeBatch } from "./executor";
import { computeExpectedAccessForMembers } from "./expected";
import { loadMemberFacts } from "./facts";
import { STALE_PREVIEW_MESSAGE } from "./messages";
import {
  fingerprintPlan,
  isExecutable,
  planOperations,
  requirementFor,
} from "./plan";
import { getAccessProvider, listAccessProviders } from "./providers/registry";
import type { AccessProvider } from "./providers/types";
import { loadRepoLabels } from "./repo-labels";
import { retryOnSerializationFailure } from "./retry";
import {
  buildPlanContext,
  loadAccessRules,
  loadProviderSnapshot,
  loadTeamProjects,
} from "./state";
import type { ProviderSnapshot } from "./state";
import type {
  AccessProviderKey,
  AccessRuleInput,
  AccessSubjectSnapshot,
  AccountState,
  MemberFacts,
  PlannedOperation,
} from "./types";

/** Rules, member data and the snapshot are read as of one moment. */
const SNAPSHOT_ISOLATION: PgTransactionConfig = {
  isolationLevel: "serializable",
};

export { STALE_PREVIEW_MESSAGE } from "./messages";

/** Which members a mutation can change the expected access of. */
export interface AccessChangeScope<T> {
  /**
   * Existing members, known before the mutation runs, or `"all"` for
   * changes that can affect anyone (rules, delegation, project status,
   * deleting a team).
   */
  memberIds?: readonly string[] | "all";
  /** Members that only exist after the mutation, e.g. a created member. */
  createdMemberIds?: (result: T) => readonly string[];
}

/** A database-only change; it may run twice (preview, commit). */
export type AccessMutation<T> = (tx: Transaction) => Promise<T>;

export interface BlockedOperation {
  operation: PlannedOperation;
  reason: "unauthorized" | "precondition";
}

export interface AccessPreviewProvider {
  key: AccessProviderKey;
  label: string;
  configured: boolean;
  /** Applied when „Zastosuj zmiany także na …" is checked. */
  operations: PlannedOperation[];
  /** Shown but never executed; they stay visible as discrepancies. */
  blocked: BlockedOperation[];
  /** Covers `operations` and `blocked`; sent back on commit. */
  fingerprint: string;
  /** Default state of the checkbox: at least one operation can be applied. */
  applyByDefault: boolean;
}

/** Names for rendering operations (targets, members, account avatars). */
export interface AccessPreviewLabels {
  /** By `targetKey`. */
  targets: Record<string, string>;
  members: Record<string, string>;
  /** By external_account.id. */
  avatars: Record<string, string>;
  /** external_account.id of accounts that were matched automatically. */
  matchedAccounts: string[];
}

export interface AccessPreview {
  providers: AccessPreviewProvider[];
  labels: AccessPreviewLabels;
  /** Non-blocking remarks for the person confirming (e.g. a lookup that failed). */
  notes?: string[];
}

export const EMPTY_ACCESS_PREVIEW: AccessPreview = {
  providers: [],
  labels: { targets: {}, members: {}, avatars: {}, matchedAccounts: [] },
};

function configuredProviders(): AccessProvider[] {
  return listAccessProviders().filter((provider) => provider.isConfigured());
}

export interface AccessApproval {
  apply: boolean;
  fingerprint: string;
}

export type AccessApprovals = Partial<
  Record<AccessProviderKey, AccessApproval>
>;

interface ProviderPlan {
  provider: AccessProvider;
  operations: PlannedOperation[];
}

interface PlannedChange<T> {
  result: T;
  /** Created member id → stable alias, for fingerprints. */
  aliases: Map<string, string>;
  plans: ProviderPlan[];
  snapshots: ProviderSnapshot[];
  rules: AccessRuleInput[];
  factsBefore: MemberFacts[];
  factsAfter: MemberFacts[];
  accountsBefore: AccountState[];
  /** Repository names from before and after, for unlinked and new ones. */
  repoLabels: Record<string, string>;
}

/**
 * Runs `fn` in a transaction that is always rolled back, returning what
 * `fn` returned — for computing the effects of a mutation without keeping
 * them.
 */
export async function withRollback<T>(
  run: (tx: Transaction) => Promise<T>,
  config?: PgTransactionConfig,
): Promise<T> {
  const outcome: { done: boolean; value?: T } = { done: false };
  try {
    await db.transaction(async (tx) => {
      outcome.value = await run(tx);
      outcome.done = true;
      tx.rollback();
    }, config);
  } catch (error) {
    if (!(error instanceof TransactionRollbackError) || !outcome.done) {
      throw error;
    }
  }
  return outcome.value as T;
}

/** Identity of a target operation, to tell new ones from already pending. */
function operationKey(operation: PlannedOperation): string {
  return JSON.stringify([
    operation.kind,
    targetKey(operation.target),
    operation.grantee === null ? null : targetKey(operation.grantee),
    operation.level,
    operation.previousLevel,
  ]);
}

async function planChange<T>(
  tx: Transaction,
  mutate: AccessMutation<T>,
  scope: AccessChangeScope<T>,
  now: Date,
  actorMemberId: string,
): Promise<PlannedChange<T>> {
  const providers = configuredProviders();
  const existingIds = scope.memberIds ?? [];
  const factsBefore = await loadMemberFacts(tx, existingIds);
  const rulesBefore = await loadAccessRules(tx);
  const reposBefore = await loadRepoLabels(tx);
  // Before the mutation, so that members it doesn't affect show no changes.
  for (const provider of providers) {
    await provider.ensureIdentities?.(tx, existingIds);
  }
  const snapshotsBefore = new Map<AccessProviderKey, ProviderSnapshot>();
  for (const provider of providers) {
    snapshotsBefore.set(
      provider.key,
      await loadProviderSnapshot(tx, provider.key),
    );
  }

  const targetOperationsBefore = new Map<AccessProviderKey, Set<string>>();
  for (const provider of providers) {
    const targets = snapshotsBefore.get(provider.key)?.targets ?? [];
    const operations =
      (await provider.listTargetOperations?.(tx, targets)) ?? [];
    targetOperationsBefore.set(
      provider.key,
      new Set(operations.map((operation) => operationKey(operation))),
    );
  }

  const result = await guardRoleHierarchy(tx, actorMemberId, mutate);

  const createdIds = scope.createdMemberIds?.(result) ?? [];
  const affectedIds =
    existingIds === "all" ? "all" : [...existingIds, ...createdIds];
  // Again, for created members and changed e-mails.
  for (const provider of providers) {
    await provider.ensureIdentities?.(tx, affectedIds);
  }
  const factsAfter = await loadMemberFacts(tx, affectedIds);
  // Deleted members only appear before, created ones only after.
  const memberIds = [
    ...new Set([...factsBefore, ...factsAfter].map(({ memberId }) => memberId)),
  ];
  const rulesAfter = await loadAccessRules(tx);
  const repoLabels = { ...reposBefore, ...(await loadRepoLabels(tx)) };
  const teamProjects = await loadTeamProjects(tx);
  const before = computeExpectedAccessForMembers(factsBefore, rulesBefore);
  const after = computeExpectedAccessForMembers(factsAfter, rulesAfter);

  const plans: ProviderPlan[] = [];
  const snapshots: ProviderSnapshot[] = [];
  for (const provider of providers) {
    const snapshot = await loadProviderSnapshot(tx, provider.key);
    snapshots.push(snapshot);
    const context = buildPlanContext(
      provider,
      snapshot,
      rulesAfter,
      teamProjects,
      now,
    );
    const knownBefore = targetOperationsBefore.get(provider.key);
    const targetOperations = (
      (await provider.listTargetOperations?.(tx, snapshot.targets)) ?? []
    )
      .filter((operation) => knownBefore?.has(operationKey(operation)) !== true)
      .map((operation) => ({
        ...operation,
        requires: requirementFor(context, operation),
      }));
    plans.push({
      provider,
      operations: [
        ...planOperations({
          ...context,
          scope: "delta",
          memberIds,
          before,
          after,
          accountsBefore: snapshotsBefore.get(provider.key)?.accounts,
        }),
        ...targetOperations,
      ],
    });
  }

  return {
    result,
    aliases: new Map(createdIds.map((id, index) => [id, `created:${index}`])),
    plans,
    snapshots,
    rules: [...rulesBefore, ...rulesAfter],
    factsBefore,
    factsAfter,
    repoLabels,
    accountsBefore: [...snapshotsBefore.values()].flatMap(
      ({ accounts }) => accounts,
    ),
  };
}

function splitOperations(
  permissions: MemberPermissions,
  operations: readonly PlannedOperation[],
) {
  const applicable: PlannedOperation[] = [];
  const blocked: BlockedOperation[] = [];
  for (const operation of operations) {
    if (!isExecutable(operation)) {
      blocked.push({ operation, reason: "precondition" });
    } else if (canApplyOperation(permissions, operation)) {
      applicable.push(operation);
    } else {
      blocked.push({ operation, reason: "unauthorized" });
    }
  }
  return { applicable, blocked };
}

async function loadAvatars(
  plans: readonly ProviderPlan[],
): Promise<{ avatars: Record<string, string>; matchedAccounts: string[] }> {
  const accountIds = [
    ...new Set(
      plans.flatMap(({ operations }) =>
        operations.flatMap(({ account }) =>
          account?.accountId == null ? [] : [account.accountId],
        ),
      ),
    ),
  ];
  if (accountIds.length === 0) {
    return { avatars: {}, matchedAccounts: [] };
  }
  const rows = await db
    .select({
      id: externalAccount.id,
      avatarUrl: externalAccount.avatarUrl,
      linkSource: externalAccount.linkSource,
    })
    .from(externalAccount)
    .where(inArray(externalAccount.id, accountIds));
  return {
    avatars: Object.fromEntries(
      rows.flatMap(({ id, avatarUrl }) =>
        avatarUrl === null ? [] : [[id, avatarUrl]],
      ),
    ),
    matchedAccounts: rows
      .filter(({ linkSource }) => linkSource === "matched")
      .map(({ id }) => id),
  };
}

/**
 * Names for what the returned operations (applicable or blocked) refer to,
 * and nothing else, so a preview doesn't leak unrelated targets or members.
 */
function previewLabels<T>(
  planned: PlannedChange<T>,
  extra: Pick<AccessPreviewLabels, "avatars" | "matchedAccounts">,
): AccessPreviewLabels {
  const known: Record<string, string> = { ...planned.repoLabels };
  for (const rule of planned.rules) {
    if (rule.targetLabel !== null) {
      known[targetKey(rule.target)] = rule.targetLabel;
    }
  }
  for (const snapshot of planned.snapshots) {
    for (const state of snapshot.targets) {
      known[targetKey(state.target)] = state.label;
    }
  }
  const names = new Map<string, string>();
  for (const facts of [...planned.factsBefore, ...planned.factsAfter]) {
    names.set(facts.memberId, facts.fullName);
  }

  const targets: Record<string, string> = {};
  const members: Record<string, string> = {};
  for (const { operations } of planned.plans) {
    for (const operation of operations) {
      for (const ref of [operation.target, operation.grantee]) {
        if (ref === null) {
          continue;
        }
        const key = targetKey(ref);
        if (key in known) {
          targets[key] = known[key];
        }
      }
      const name =
        operation.memberId === null ? undefined : names.get(operation.memberId);
      if (operation.memberId !== null && name !== undefined) {
        members[operation.memberId] = name;
      }
    }
  }
  return { targets, members, ...extra };
}

/**
 * The platform changes a mutation would cause, per platform, without
 * keeping the mutation. `mutate` must only touch the database (it runs in
 * a rolled-back transaction, and again on commit). Without a configured
 * platform the mutation still runs and rolls back to validate authorization.
 */
export async function previewAccessChanges<T>(
  mutate: AccessMutation<T>,
  options: AccessChangeScope<T> & { permissions: MemberPermissions },
): Promise<AccessPreview> {
  if (configuredProviders().length === 0) {
    await retryOnSerializationFailure(async () =>
      withRollback(
        async (tx) =>
          guardRoleHierarchy(tx, options.permissions.memberId, mutate),
        SNAPSHOT_ISOLATION,
      ),
    );
    return EMPTY_ACCESS_PREVIEW;
  }
  const planned = await retryOnSerializationFailure(async () =>
    withRollback(
      async (tx) =>
        planChange(
          tx,
          mutate,
          options,
          new Date(),
          options.permissions.memberId,
        ),
      SNAPSHOT_ISOLATION,
    ),
  );
  const accountLabels = await loadAvatars(planned.plans);
  return {
    labels: previewLabels(planned, accountLabels),
    providers: planned.plans.map(({ provider, operations }) => {
      const { applicable, blocked } = splitOperations(
        options.permissions,
        operations,
      );
      return {
        key: provider.key,
        label: provider.label,
        configured: provider.isConfigured(),
        operations: applicable,
        blocked,
        fingerprint: fingerprintPlan(operations, planned.aliases),
        applyByDefault: applicable.length > 0,
      };
    }),
  };
}

export interface CommitResult<T> {
  result: T;
  executions: BatchExecutionResult[];
}

/**
 * Runs the mutation and records the approved platform changes in one
 * transaction, then executes them. The plan is recomputed inside the
 * transaction: if it differs from the approved preview, nothing is saved
 * and the user has to review the new diff. Unchecked platforms only change
 * HRownik; their differences stay visible as discrepancies.
 */
export async function commitWithAccessChanges<T>(
  mutate: AccessMutation<T>,
  options: AccessChangeScope<T> & {
    permissions: MemberPermissions;
    approved: AccessApprovals;
    /** E.g. 'member.update' — shown in the operation history. */
    origin: string;
  },
): Promise<CommitResult<T>> {
  if (configuredProviders().length === 0) {
    const result = await withRoleHierarchy(
      options.permissions.memberId,
      mutate,
    );
    publishedDataChanged();
    return { result, executions: [] };
  }
  const { result, batchIds } = await retryOnSerializationFailure(async () =>
    db.transaction(async (tx) => {
      const planned = await planChange(
        tx,
        mutate,
        options,
        new Date(),
        options.permissions.memberId,
      );
      const existingMemberIds = new Set(
        planned.factsAfter.map(({ memberId }) => memberId),
      );
      const memberNames = new Map(
        [...planned.factsBefore, ...planned.factsAfter].map((facts) => [
          facts.memberId,
          facts.fullName,
        ]),
      );

      const createdBatchIds: string[] = [];
      for (const { provider, operations } of planned.plans) {
        const approval = options.approved[provider.key];
        if (approval?.apply !== true) {
          continue;
        }
        if (
          fingerprintPlan(operations, planned.aliases) !== approval.fingerprint
        ) {
          throw new OperationError("conflict", STALE_PREVIEW_MESSAGE);
        }
        const { applicable } = splitOperations(options.permissions, operations);
        if (applicable.length === 0) {
          continue;
        }
        createdBatchIds.push(
          await createOperationBatch(tx, {
            provider: provider.key,
            origin: options.origin,
            createdByMemberId: options.permissions.memberId,
            operations: applicable,
            memberNames,
            accounts: planned.accountsBefore,
            existingMemberIds,
          }),
        );
      }

      return { result: planned.result, batchIds: createdBatchIds };
    }, SNAPSHOT_ISOLATION),
  );

  publishedDataChanged();

  const executions: BatchExecutionResult[] = [];
  for (const batchId of batchIds) {
    executions.push(await executeBatch(batchId, { interactive: true }));
  }
  return { result, executions };
}

/**
 * Persists approved operations as a durable batch. Names and accounts are
 * copied in, so the batch stays readable and retryable after a member is
 * deleted.
 */
export async function createOperationBatch(
  executor: DatabaseExecutor,
  input: {
    provider: AccessProviderKey;
    origin: string;
    createdByMemberId: string | null;
    operations: readonly PlannedOperation[];
    memberNames: ReadonlyMap<string, string>;
    accounts: readonly AccountState[];
    /** Members still in the database; others are referenced by snapshot only. */
    existingMemberIds: ReadonlySet<string>;
  },
): Promise<string> {
  const subjectSnapshot: AccessSubjectSnapshot = {};
  for (const operation of input.operations) {
    if (operation.memberId === null) {
      continue;
    }
    subjectSnapshot[operation.memberId] = {
      fullName: input.memberNames.get(operation.memberId) ?? "",
      accounts: input.accounts
        .filter((account) => account.memberId === operation.memberId)
        .map((account) => ({
          accountId: account.id,
          externalId: account.externalId,
          handle: account.handle,
          displayName: account.displayName,
        })),
    };
  }

  const producesLinks =
    getAccessProvider(input.provider)?.capabilities.inviteProducesLink === true;
  const [batch] = await executor
    .insert(accessOperationBatch)
    .values({
      provider: input.provider,
      origin: input.origin,
      subjectSnapshot,
      createdByMemberId: input.createdByMemberId,
    })
    .returning({ id: accessOperationBatch.id });

  await executor.insert(accessOperation).values(
    input.operations.map((operation, position) => ({
      batchId: batch.id,
      position,
      provider: operation.provider,
      kind: operation.kind,
      targetKind: operation.target.kind,
      targetId: operation.target.id,
      externalAccountId: operation.account?.accountId ?? null,
      memberId:
        operation.memberId !== null &&
        input.existingMemberIds.has(operation.memberId)
          ? operation.memberId
          : null,
      accountSnapshot: operation.account,
      accessLevel: operation.level,
      requires: operation.requires,
      payload: {
        previousLevel: operation.previousLevel,
        grantee: operation.grantee,
        precondition: operation.precondition,
        reasons: operation.reasons,
        memberName:
          operation.memberId === null
            ? null
            : (input.memberNames.get(operation.memberId) ?? null),
        interactive: producesLinks && operation.kind === "invite",
      },
    })),
  );
  return batch.id;
}
