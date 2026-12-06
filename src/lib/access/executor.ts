import { and, asc, eq, inArray, isNull, lte, or } from "drizzle-orm";

import { db } from "@/db";
import {
  accessEvent,
  accessOperation,
  accessOperationBatch,
  externalMembership,
} from "@/db/schema/access";

import { isRootTarget, operationKey, targetKey } from "./catalog";
import { computeExpectedAccessForMembers } from "./expected";
import { loadMemberFacts } from "./facts";
import { withProviderLock } from "./locks";
import {
  isExecutable,
  isProtected,
  planOperations,
  planUnknownAccountRemoval,
} from "./plan";
import { getAccessProvider } from "./providers/registry";
import type {
  AccessProvider,
  ExecutableOperation,
  OperationResult,
} from "./providers/types";
import { loadPlanContext } from "./state";
import type {
  AccessProviderKey,
  AccountSnapshot,
  OperationStatus,
  PlannedOperation,
  Requirement,
  TargetRef,
} from "./types";

/** Attempts before a retryable failure is reported as failed for good. */
export const MAX_OPERATION_ATTEMPTS = 5;
const LOCK_WAIT_MS = 30_000;
const NOT_NEEDED_MESSAGE = "Operacja nie jest już potrzebna.";

export interface ExecutedOperation {
  id: string;
  kind: PlannedOperation["kind"];
  target: TargetRef;
  account: AccountSnapshot | null;
  memberId: string | null;
  status: OperationStatus;
  error: string | null;
  /** Single-use invite link, shown to the operator once; never stored. */
  inviteUrl: string | null;
}

export interface BatchExecutionResult {
  batchId: string;
  provider: AccessProviderKey | null;
  operations: ExecutedOperation[];
}

type OperationRow = typeof accessOperation.$inferSelect;

function isRequirement(value: string): value is Requirement {
  return value === "board" || value.startsWith("project:");
}

export function toPlannedOperation(row: OperationRow): PlannedOperation {
  return {
    provider: row.provider,
    kind: row.kind,
    target: { provider: row.provider, kind: row.targetKind, id: row.targetId },
    account: row.accountSnapshot,
    memberId: row.memberId,
    level: row.accessLevel,
    previousLevel: row.payload.previousLevel,
    grantee: row.payload.grantee,
    precondition: row.payload.precondition,
    requires: isRequirement(row.requires) ? row.requires : "board",
    reasons: row.payload.reasons,
  };
}

function retryDelayMs(attempts: number): number {
  return Math.min(60_000 * 2 ** Math.max(attempts - 1, 0), 3_600_000);
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Whether a retried operation is still needed: the expected and actual
 * state are recomputed for the member (or, for an unlinked account, its
 * approved removal is checked again).
 */
export async function isOperationStillJustified(
  provider: AccessProvider,
  row: OperationRow,
): Promise<boolean> {
  const planned = toPlannedOperation(row);
  const { context, rules } = await loadPlanContext(db, provider);
  const account =
    row.externalAccountId === null
      ? null
      : (context.accounts.find(({ id }) => id === row.externalAccountId) ??
        null);
  if (row.externalAccountId !== null && account === null) {
    return false;
  }

  const memberId = planned.memberId ?? account?.memberId ?? null;
  if (memberId === null) {
    if (account === null) {
      return false;
    }
    // Approved cleanup of an account whose member was deleted.
    if (isRootTarget(planned.target)) {
      return planUnknownAccountRemoval(context, account)?.kind === planned.kind;
    }
    return (
      !isProtected(context, null, account, planned.target) &&
      context.memberships.some(
        (fact) =>
          fact.accountId === account.id &&
          targetKey(fact.target) === targetKey(planned.target),
      )
    );
  }

  const facts = await loadMemberFacts(db, [memberId]);
  const operations = planOperations({
    ...context,
    scope: "full",
    memberIds: [memberId],
    before: [],
    after: computeExpectedAccessForMembers(facts, rules),
  });
  const key = operationKey({ ...planned, memberId });
  return operations.some(
    (operation) =>
      operationKey(operation) === key &&
      operation.level === planned.level &&
      isExecutable(operation),
  );
}

async function recordMembership(
  row: OperationRow,
  outcome: Extract<OperationResult, { status: "succeeded" }>,
) {
  if (row.externalAccountId === null) {
    return;
  }
  const accountId = row.externalAccountId;
  const sameTarget = and(
    eq(externalMembership.externalAccountId, accountId),
    eq(externalMembership.targetKind, row.targetKind),
    eq(externalMembership.targetId, row.targetId),
  );

  if (row.kind === "remove_from_platform") {
    await db
      .delete(externalMembership)
      .where(
        and(
          eq(externalMembership.externalAccountId, accountId),
          eq(externalMembership.provider, row.provider),
        ),
      );
  } else if (row.kind === "cancel_invite" || row.kind === "remove") {
    await db.delete(externalMembership).where(sameTarget);
  } else if (row.kind !== "set_target_permission") {
    // Target-to-target grants live in provider-specific snapshot tables;
    // everything else leaves the account holding the target.
    const values = {
      state:
        outcome.membership?.state ??
        (row.kind === "invite" ? "invited" : "member"),
      accessLevel:
        outcome.membership?.level === undefined
          ? row.accessLevel
          : outcome.membership.level,
      externalRef: outcome.membership?.externalRef ?? null,
      expiresAt: outcome.membership?.expiresAt ?? null,
      detail: null,
      seenVia: "operation" as const,
      seenAt: new Date(),
    };
    await db
      .insert(externalMembership)
      .values({
        ...values,
        externalAccountId: accountId,
        provider: row.provider,
        targetKind: row.targetKind,
        targetId: row.targetId,
      })
      .onConflictDoUpdate({
        target: [
          externalMembership.externalAccountId,
          externalMembership.targetKind,
          externalMembership.targetId,
        ],
        set: values,
      });
  }
}

async function runOperation(
  provider: AccessProvider,
  row: OperationRow,
  options: { recheck: boolean; triggeredByMemberId: string | null },
): Promise<ExecutedOperation> {
  const planned = toPlannedOperation(row);
  const result = (
    status: OperationStatus,
    error: string | null,
    inviteUrl: string | null = null,
  ): ExecutedOperation => ({
    id: row.id,
    kind: row.kind,
    target: planned.target,
    account: row.accountSnapshot,
    memberId: row.memberId,
    status,
    error,
    inviteUrl,
  });

  const claimedRows = await db
    .update(accessOperation)
    .set({
      status: "running",
      attempts: row.attempts + 1,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(accessOperation.id, row.id),
        eq(accessOperation.status, "pending"),
      ),
    )
    .returning();
  if (claimedRows.length === 0) {
    return result(row.status, row.lastError);
  }
  const [claimed] = claimedRows;

  if (
    (options.recheck || row.attempts > 0) &&
    !(await isOperationStillJustified(provider, row))
  ) {
    await db
      .update(accessOperation)
      .set({
        status: "skipped",
        lastError: NOT_NEEDED_MESSAGE,
        updatedAt: new Date(),
      })
      .where(eq(accessOperation.id, row.id));
    return result("skipped", NOT_NEEDED_MESSAGE);
  }

  const executable: ExecutableOperation = {
    ...planned,
    id: row.id,
    attempt: claimed.attempts,
  };
  let outcome: OperationResult;
  try {
    const live = await provider.readLiveState?.(executable);
    outcome =
      live === "applied"
        ? { status: "succeeded", detail: "Stan na platformie był już zgodny." }
        : await provider.execute(executable, {
            triggeredByMemberId: options.triggeredByMemberId,
          });
  } catch (error) {
    outcome = { status: "failed", error: errorMessage(error), retryable: true };
  }

  const now = new Date();
  let status: OperationStatus;
  let error: string | null = null;
  if (outcome.status === "succeeded") {
    status = "succeeded";
    await recordMembership(row, outcome);
    await db
      .update(accessOperation)
      .set({
        status,
        lastError: null,
        nextAttemptAt: null,
        executedAt: now,
        result: outcome.detail === undefined ? {} : { detail: outcome.detail },
        updatedAt: now,
      })
      .where(eq(accessOperation.id, row.id));
  } else {
    error = outcome.error;
    const retry =
      outcome.retryable && claimed.attempts < MAX_OPERATION_ATTEMPTS;
    status = retry ? "pending" : "failed";
    await db
      .update(accessOperation)
      .set({
        status,
        lastError: outcome.error,
        nextAttemptAt: retry
          ? new Date(
              now.getTime() +
                (outcome.retryAfterMs ?? retryDelayMs(claimed.attempts)),
            )
          : null,
        updatedAt: now,
      })
      .where(eq(accessOperation.id, row.id));
  }

  await db.insert(accessEvent).values({
    provider: row.provider,
    action: row.kind,
    targetKind: row.targetKind,
    targetId: row.targetId,
    externalAccountId: row.externalAccountId,
    memberId: row.memberId,
    operationId: row.id,
    subjectSnapshot: {
      memberName: row.payload.memberName,
      account: row.accountSnapshot,
    },
    result: outcome.status === "succeeded" ? "ok" : "error",
    // The invite link is deliberately not logged.
    detail: outcome.status === "succeeded" ? (outcome.detail ?? null) : error,
    triggeredByMemberId: options.triggeredByMemberId,
  });

  return result(
    status,
    error,
    outcome.status === "succeeded" ? (outcome.inviteUrl ?? null) : null,
  );
}

/** Marks the batch completed once none of its operations is left to run. */
export async function refreshBatchStatus(
  batchId: string,
): Promise<OperationRow[]> {
  const rows = await db
    .select()
    .from(accessOperation)
    .where(eq(accessOperation.batchId, batchId))
    .orderBy(asc(accessOperation.position));
  const unfinished = rows.some(
    ({ status }) => status === "pending" || status === "running",
  );
  await db
    .update(accessOperationBatch)
    .set({ status: unfinished ? "pending" : "completed" })
    .where(eq(accessOperationBatch.id, batchId));
  return rows;
}

/**
 * Executes the due operations of a batch, one by one, under the provider's
 * lock. Never throws: failures end up on the operations (and in the audit
 * log) for the UI and for retries by the worker.
 *
 * `recheck` re-validates each operation against the current state first
 * (always done for retries).
 */
export async function executeBatch(
  batchId: string,
  options: {
    operationIds?: readonly string[];
    recheck?: boolean;
    triggeredByMemberId?: string | null;
    lock?: "wait" | "try";
  } = {},
): Promise<BatchExecutionResult> {
  const results = new Map<string, ExecutedOperation>();
  let providerKey: AccessProviderKey | null = null;
  try {
    const batch = await db.query.accessOperationBatch.findFirst({
      where: eq(accessOperationBatch.id, batchId),
    });
    if (batch === undefined) {
      return { batchId, provider: null, operations: [] };
    }
    providerKey = batch.provider;
    const provider = getAccessProvider(batch.provider);

    if (provider?.isConfigured() === true) {
      await withProviderLock(
        batch.provider,
        options.lock === "try"
          ? { kind: "try" }
          : { kind: "wait", timeoutMs: LOCK_WAIT_MS },
        async () => {
          const now = new Date();
          const due = await db
            .select()
            .from(accessOperation)
            .where(
              and(
                eq(accessOperation.batchId, batchId),
                eq(accessOperation.status, "pending"),
                or(
                  isNull(accessOperation.nextAttemptAt),
                  lte(accessOperation.nextAttemptAt, now),
                ),
                options.operationIds === undefined
                  ? undefined
                  : inArray(accessOperation.id, [...options.operationIds]),
              ),
            )
            .orderBy(asc(accessOperation.position));
          for (const row of due) {
            results.set(
              row.id,
              await runOperation(provider, row, {
                recheck: options.recheck === true,
                triggeredByMemberId:
                  options.triggeredByMemberId ?? batch.createdByMemberId,
              }),
            );
          }
        },
      );
    }

    const rows = await refreshBatchStatus(batchId);

    return {
      batchId,
      provider: providerKey,
      operations: rows.map(
        (row) =>
          results.get(row.id) ?? {
            id: row.id,
            kind: row.kind,
            target: {
              provider: row.provider,
              kind: row.targetKind,
              id: row.targetId,
            },
            account: row.accountSnapshot,
            memberId: row.memberId,
            status: row.status,
            error: row.lastError,
            inviteUrl: null,
          },
      ),
    };
  } catch (error) {
    console.warn(`[access] executing batch ${batchId} failed:`, error);
    return {
      batchId,
      provider: providerKey,
      operations: [...results.values()],
    };
  }
}
