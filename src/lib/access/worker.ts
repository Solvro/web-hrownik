import { and, eq, isNull, lt, lte, or } from "drizzle-orm";

import { db } from "@/db";
import { accessOperation } from "@/db/schema/access";

import { executeBatch } from "./executor";
import { listAccessProviders } from "./providers/registry";
import type { ScanOutcome } from "./scan";
import { runAccessScan } from "./scan";
import type { AccessProviderKey, OperationStatus } from "./types";

// An operation still `running` after this long was interrupted (crash,
// timeout). Providers are idempotent, so running it again is safe.
const STALE_RUNNING_MS = 15 * 60_000;

export interface WorkerSummary {
  batches: number;
  operations: Partial<Record<OperationStatus, number>>;
}

/**
 * Finishes approved operations: retries the due ones (after checking they
 * are still needed) and resumes batches interrupted mid-way. Called by
 * `POST /api/v1/cron/access-worker`.
 */
export async function runAccessWorker(
  options: { limit?: number } = {},
): Promise<WorkerSummary> {
  const now = new Date();
  await db
    .update(accessOperation)
    .set({ status: "pending", nextAttemptAt: null, updatedAt: now })
    .where(
      and(
        eq(accessOperation.status, "running"),
        lt(
          accessOperation.updatedAt,
          new Date(now.getTime() - STALE_RUNNING_MS),
        ),
      ),
    );

  const due = await db
    .selectDistinct({ batchId: accessOperation.batchId })
    .from(accessOperation)
    .where(
      and(
        eq(accessOperation.status, "pending"),
        or(
          isNull(accessOperation.nextAttemptAt),
          lte(accessOperation.nextAttemptAt, now),
        ),
      ),
    )
    .limit(options.limit ?? 50);

  const summary: WorkerSummary = { batches: 0, operations: {} };
  for (const { batchId } of due) {
    // No waiting: a locked platform is busy with a scan or a request.
    const result = await executeBatch(batchId, {
      recheck: true,
      interactive: false,
      waitMs: 0,
    });
    summary.batches += 1;
    for (const operation of result.operations) {
      summary.operations[operation.status] =
        (summary.operations[operation.status] ?? 0) + 1;
    }
  }
  return summary;
}

/** Full scan of every configured platform. Called by `POST /api/v1/cron/access-scan`. */
export async function runScheduledScans(): Promise<
  Partial<Record<AccessProviderKey, ScanOutcome>>
> {
  const outcomes: Partial<Record<AccessProviderKey, ScanOutcome>> = {};
  for (const provider of listAccessProviders()) {
    if (provider.isConfigured()) {
      outcomes[provider.key] = await runAccessScan(provider);
    }
  }
  return outcomes;
}
