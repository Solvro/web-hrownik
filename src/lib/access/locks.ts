import { db } from "@/db";

import type { AccessProviderKey } from "./types";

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
      await connection`SELECT pg_advisory_unlock(hashtext(${key}))`;
    }
  } finally {
    connection.release();
  }
}
