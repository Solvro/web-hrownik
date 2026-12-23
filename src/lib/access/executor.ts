import { and, asc, eq, inArray, isNull, lte, or } from "drizzle-orm";

import { db } from "@/db";
import {
  accessEvent,
  accessOperation,
  accessOperationBatch,
} from "@/db/schema/access";

import { isRootTarget, keyOfOperation, targetKey } from "./catalog";
import { OPERATION_KIND_LABELS } from "./describe";
import { computeExpectedAccessForMembers } from "./expected";
import { loadMemberFacts } from "./facts";
import { withProviderLock } from "./locks";
import type { PlanContext } from "./plan";
import {
  buildOperation,
  computeFindings,
  isExecutable,
  isProtected,
  planUnknownAccountRemovals,
  toAccountSnapshot,
} from "./plan";
import { getAccessProvider } from "./providers/registry";
import type {
  AccessProvider,
  ExecutableOperation,
  MembershipUpdate,
  OperationResult,
} from "./providers/types";
import { runAccessScan } from "./scan";
import { removeAllMemberships, setMembership } from "./snapshot";
import { loadPlanContext } from "./state";
import type {
  AccessProviderKey,
  AccessRuleInput,
  AccountSnapshot,
  OperationStatus,
  PlannedOperation,
  Requirement,
  TargetRef,
} from "./types";

/** Attempts before a retryable failure is reported as failed for good. */
export const MAX_OPERATION_ATTEMPTS = 5;
/** How long a request waits for a scan or another batch before queueing. */
const INLINE_LOCK_WAIT_MS = 5000;
const NOT_NEEDED_MESSAGE = "Operacja nie jest już potrzebna.";
export const INVITE_LINK_EXPIRED_MESSAGE =
  "Link zaproszenia trzeba wygenerować ponownie.";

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
  /**
   * The platform was busy (scan or another batch): pending operations were
   * left for the worker.
   */
  queued: boolean;
  operations: ExecutedOperation[];
}

export interface ExecuteBatchOptions {
  operationIds?: readonly string[];
  /** Re-validate each operation first (always done for retries). */
  recheck?: boolean;
  triggeredByMemberId?: string | null;
  /**
   * Someone waits for the result, so operations producing invite links may
   * run. The worker runs non-interactively.
   */
  interactive?: boolean;
  /** How long to wait for the provider lock. */
  waitMs?: number;
}

type OperationRow = typeof accessOperation.$inferSelect;

interface PlanState {
  context: PlanContext;
  rules: AccessRuleInput[];
}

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
 * The operation as it would be planned now, or null when it's no longer
 * needed. Uses the account's current link: an account unlinked since
 * (swap, deleted member) is checked as an unlinked account, one linked to
 * someone else against that member's expected access.
 */
export async function findCurrentOperation(
  provider: AccessProvider,
  row: OperationRow,
  state?: PlanState,
): Promise<PlannedOperation | null> {
  const planned = toPlannedOperation(row);
  const { context, rules } = state ?? (await loadPlanContext(db, provider));

  if (planned.kind === "set_target_permission") {
    const needed =
      (await provider.isOperationStillNeeded?.(planned, {
        rules: rules.filter((rule) => rule.provider === provider.key),
        targets: context.targets,
        accounts: context.accounts,
        memberships: context.memberships,
        exceptions: context.exceptions,
        now: context.now,
      })) ?? true;
    return needed ? buildOperation(context, planned) : null;
  }

  const account =
    row.externalAccountId === null
      ? null
      : context.accounts.find(({ id }) => id === row.externalAccountId);
  if (account === undefined) {
    return null;
  }
  const ownerId = account === null ? planned.memberId : account.memberId;

  if (account !== null && ownerId === null) {
    if (isRootTarget(planned.target)) {
      return (
        planUnknownAccountRemovals(context, account).find(
          ({ kind }) => kind === planned.kind,
        ) ?? null
      );
    }
    const holds = context.memberships.some(
      (fact) =>
        fact.accountId === account.id &&
        targetKey(fact.target) === targetKey(planned.target),
    );
    return planned.kind === "remove" &&
      holds &&
      !isProtected(context, null, account, planned.target)
      ? buildOperation(context, {
          ...planned,
          account: toAccountSnapshot(account),
          memberId: null,
        })
      : null;
  }
  if (ownerId === null) {
    return null;
  }

  const facts = await loadMemberFacts(db, [ownerId]);
  const findings = computeFindings({
    ...context,
    scope: "full",
    memberIds: [ownerId],
    before: [],
    after: computeExpectedAccessForMembers(facts, rules),
  });
  const key = keyOfOperation({ ...planned, memberId: ownerId });
  return (
    findings
      .flatMap(({ operation, alternatives }) =>
        operation === null ? alternatives : [operation, ...alternatives],
      )
      .find((operation) => keyOfOperation(operation) === key) ?? null
  );
}

/**
 * Whether a retried operation should still run: still planned, still
 * executable, and still approvable by the same people.
 */
export async function isOperationStillJustified(
  provider: AccessProvider,
  row: OperationRow,
  state?: PlanState,
): Promise<boolean> {
  const current = await findCurrentOperation(provider, row, state);
  return (
    current !== null &&
    isExecutable(current) &&
    current.requires === row.requires
  );
}

function membershipValues(
  update: MembershipUpdate,
  defaults: { state: "member" | "invited"; level: string | null },
) {
  return {
    state: update.state ?? defaults.state,
    level: update.level === undefined ? defaults.level : update.level,
    externalRef: update.externalRef ?? null,
    expiresAt: update.expiresAt ?? null,
    detail: null,
  };
}

async function recordMembership(
  row: OperationRow,
  outcome: Extract<OperationResult, { status: "succeeded" }>,
) {
  if (row.externalAccountId === null) {
    return;
  }
  const accountId = row.externalAccountId;
  const target = toPlannedOperation(row).target;

  if (row.kind === "remove_from_platform") {
    await removeAllMemberships(db, accountId, row.provider);
  } else if (row.kind === "cancel_invite" || row.kind === "remove") {
    await setMembership(db, {
      accountId,
      target,
      values: null,
      seenVia: "operation",
    });
  } else if (row.kind !== "set_target_permission") {
    // Target-to-target grants live in provider-specific snapshot tables;
    // everything else leaves the account holding the target.
    await setMembership(db, {
      accountId,
      target,
      values: membershipValues(outcome.membership ?? {}, {
        state: row.kind === "invite" ? "invited" : "member",
        level: row.accessLevel,
      }),
      seenVia: "operation",
    });
  }

  await recordSideEffects(row, outcome.memberships);
}

async function recordSideEffects(
  row: OperationRow,
  memberships: { target: TargetRef; update: MembershipUpdate | null }[] = [],
) {
  if (row.externalAccountId === null) {
    return;
  }
  for (const { target, update } of memberships) {
    // Leaving the guild/org takes every role/team with it.
    if (update === null && isRootTarget(target)) {
      await removeAllMemberships(db, row.externalAccountId, row.provider);
      continue;
    }
    await setMembership(db, {
      accountId: row.externalAccountId,
      target,
      values:
        update === null
          ? null
          : membershipValues(update, { state: "member", level: null }),
      seenVia: "operation",
    });
  }
}

async function runOperation(
  provider: AccessProvider,
  row: OperationRow,
  options: {
    recheck: boolean;
    interactive: boolean;
    triggeredByMemberId: string | null;
    planState: () => Promise<PlanState>;
  },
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
  const settle = async (
    values: Partial<typeof accessOperation.$inferInsert>,
  ) => {
    await db
      .update(accessOperation)
      .set({ ...values, updatedAt: new Date() })
      .where(eq(accessOperation.id, row.id));
  };

  const recordEvent = async (
    ok: boolean,
    detail: string | null,
    action: string = row.kind,
  ) => {
    await db.insert(accessEvent).values({
      provider: row.provider,
      action,
      targetKind: row.targetKind,
      targetId: row.targetId,
      externalAccountId: row.externalAccountId,
      memberId: row.memberId,
      operationId: row.id,
      subjectSnapshot: {
        memberName: row.payload.memberName,
        account: row.accountSnapshot,
      },
      result: ok ? "ok" : "error",
      detail,
      triggeredByMemberId: options.triggeredByMemberId,
    });
  };

  // Nobody would see a link created in the background.
  if (row.payload.interactive && !options.interactive) {
    await settle({
      status: "failed",
      lastError: INVITE_LINK_EXPIRED_MESSAGE,
      nextAttemptAt: null,
    });
    await recordEvent(false, INVITE_LINK_EXPIRED_MESSAGE);
    return result("failed", INVITE_LINK_EXPIRED_MESSAGE);
  }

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

  let outcome: OperationResult;
  try {
    if (
      (options.recheck || row.attempts > 0) &&
      !(await isOperationStillJustified(
        provider,
        row,
        await options.planState(),
      ))
    ) {
      await settle({ status: "skipped", lastError: NOT_NEEDED_MESSAGE });
      await recordEvent(
        true,
        `Operacja „${OPERATION_KIND_LABELS[row.kind]}” nie była już potrzebna, więc jej nie wykonaliśmy.`,
        "operation.skip",
      );
      return result("skipped", NOT_NEEDED_MESSAGE);
    }
    const { context } = await options.planState();
    const executable: ExecutableOperation = {
      ...planned,
      id: row.id,
      attempt: claimed.attempts,
      actual:
        context.memberships.find(
          (fact) =>
            fact.accountId === row.externalAccountId &&
            targetKey(fact.target) === targetKey(planned.target),
        ) ?? null,
    };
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
    await settle({
      status,
      lastError: null,
      nextAttemptAt: null,
      executedAt: now,
      result: outcome.detail === undefined ? {} : { detail: outcome.detail },
    });
  } else {
    error = outcome.error;
    await recordSideEffects(row, outcome.memberships);
    const retry =
      outcome.retryable &&
      !row.payload.interactive &&
      claimed.attempts < MAX_OPERATION_ATTEMPTS;
    status = retry ? "pending" : "failed";
    await settle({
      status,
      lastError: outcome.error,
      nextAttemptAt: retry
        ? new Date(
            now.getTime() +
              (outcome.retryAfterMs ?? retryDelayMs(claimed.attempts)),
          )
        : null,
    });
  }

  // The invite link is deliberately not logged.
  await recordEvent(
    outcome.status === "succeeded",
    outcome.status === "succeeded" ? (outcome.detail ?? null) : error,
  );

  return result(
    status,
    error,
    outcome.status === "succeeded" ? (outcome.inviteUrl ?? null) : null,
  );
}

export async function loadBatchOperations(
  batchId: string,
): Promise<OperationRow[]> {
  return db
    .select()
    .from(accessOperation)
    .where(eq(accessOperation.batchId, batchId))
    .orderBy(asc(accessOperation.position));
}

/** Marks the batch completed once none of its operations is left to run. */
export async function updateBatchStatus(batchId: string): Promise<void> {
  const rows = await loadBatchOperations(batchId);
  const unfinished = rows.some(
    ({ status }) => status === "pending" || status === "running",
  );
  await db
    .update(accessOperationBatch)
    .set({ status: unfinished ? "pending" : "completed" })
    .where(eq(accessOperationBatch.id, batchId));
}

function toExecuted(row: OperationRow): ExecutedOperation {
  return {
    id: row.id,
    kind: row.kind,
    target: toPlannedOperation(row).target,
    account: row.accountSnapshot,
    memberId: row.memberId,
    status: row.status,
    error: row.lastError,
    inviteUrl: null,
  };
}

/**
 * Executes the due operations of a batch, one by one, under the provider's
 * lock, then refreshes the touched accounts with a member-scoped scan (best
 * effort). Never throws: failures end up on the operations (and in the
 * audit log) for the UI and for retries by the worker.
 */
export async function executeBatch(
  batchId: string,
  options: ExecuteBatchOptions = {},
): Promise<BatchExecutionResult> {
  const results = new Map<string, ExecutedOperation>();
  let providerKey: AccessProviderKey | null = null;
  let queued = false;
  try {
    const batch = await db.query.accessOperationBatch.findFirst({
      where: eq(accessOperationBatch.id, batchId),
    });
    if (batch === undefined) {
      return { batchId, provider: null, queued, operations: [] };
    }
    providerKey = batch.provider;
    const provider = getAccessProvider(batch.provider);
    const touchedAccounts = new Set<string>();

    if (provider?.isConfigured() === true) {
      // Loaded once per batch, only when an operation needs a recheck.
      let planState: Promise<PlanState> | null = null;
      const locked = await withProviderLock(
        batch.provider,
        options.waitMs ?? INLINE_LOCK_WAIT_MS,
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
            const executed = await runOperation(provider, row, {
              recheck: options.recheck === true,
              interactive: options.interactive === true,
              triggeredByMemberId:
                options.triggeredByMemberId ?? batch.createdByMemberId,
              planState: async () => {
                planState ??= loadPlanContext(db, provider);
                return planState;
              },
            });
            results.set(row.id, executed);
            if (
              executed.status === "succeeded" &&
              row.accountSnapshot !== null
            ) {
              touchedAccounts.add(row.accountSnapshot.externalId);
            }
          }
        },
      );
      queued = !locked.acquired;
      if (touchedAccounts.size > 0) {
        await runAccessScan(provider, {
          accountExternalIds: [...touchedAccounts],
          triggeredByMemberId: options.triggeredByMemberId ?? null,
        });
      }
    }

    await updateBatchStatus(batchId);
    const rows = await loadBatchOperations(batchId);
    return {
      batchId,
      provider: providerKey,
      queued,
      operations: rows.map((row) => results.get(row.id) ?? toExecuted(row)),
    };
  } catch (error) {
    console.warn(`[access] executing batch ${batchId} failed:`, error);
    return {
      batchId,
      provider: providerKey,
      queued,
      operations: [...results.values()],
    };
  }
}
