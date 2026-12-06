import { db } from "@/db";

import type { AccessProviderKey } from "./types";

type ReservedConnection = Awaited<ReturnType<typeof db.$client.reserve>>;

export type LockResult<T> = { acquired: true; value: T } | { acquired: false };

const RETRY_INTERVAL_MS = 250;

/**
 * Runs `run` while holding the provider's advisory lock, so a scan never
 * publishes a snapshot taken while operations were changing the platform
 * and two workers never execute the same batch.
 *
 * The lock is a session lock on a reserved connection rather than a
 * transaction lock: `run` talks to the platform for a long time and must
 * not keep a transaction open meanwhile. `waitMs` = 0 gives up at once.
 *
 * Waiting is polling, and every waiter holds a reserved pool connection for
 * up to `waitMs` (callers keep it <= 5 s), so concurrent waiters use pool
 * slots for that long.
 */
export async function withProviderLock<T>(
  provider: AccessProviderKey,
  waitMs: number,
  run: () => Promise<T>,
): Promise<LockResult<T>> {
  const key = `access:${provider}`;
  const connection = await db.$client.reserve();
  try {
    const deadline = Date.now() + waitMs;
    for (;;) {
      const [row] = await connection<{ locked: boolean }[]>`
        SELECT pg_try_advisory_lock(hashtext(${key})) AS locked
      `;
      if (row.locked) {
        break;
      }
      if (Date.now() >= deadline) {
        return { acquired: false };
      }
      await new Promise((resolve) => setTimeout(resolve, RETRY_INTERVAL_MS));
    }
    try {
      return { acquired: true, value: await run() };
    } finally {
      await unlockOrDiscard(connection, key);
    }
  } finally {
    connection.release();
  }
}

/**
 * Never lets a connection go back to the pool with the lock still held:
 * if unlocking fails, falls back to dropping all session locks and then to
 * terminating the backend (which releases its locks). Never throws, so the
 * error from `run` is the one that propagates.
 */
async function unlockOrDiscard(
  connection: ReservedConnection,
  key: string,
): Promise<void> {
  try {
    await connection`SELECT pg_advisory_unlock(hashtext(${key}))`;
    return;
  } catch {
    // fall through
  }
  try {
    await connection`SELECT pg_advisory_unlock_all()`;
    return;
  } catch {
    // fall through
  }
  try {
    await connection`SELECT pg_terminate_backend(pg_backend_pid())`;
  } catch {
    // The connection is already unusable, so its session (and lock) is gone.
  }
}
