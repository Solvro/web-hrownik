import { sql } from "drizzle-orm";

import type { Transaction } from "@/db";
import { db } from "@/db";

import type { AccessProviderKey } from "./types";

export type LockResult<T> = { acquired: true; value: T } | { acquired: false };

// Postgres error raised when `lock_timeout` expires.
const LOCK_NOT_AVAILABLE = "55P03";

function isLockTimeout(error: unknown): boolean {
  const cause =
    error instanceof Error && error.cause !== undefined ? error.cause : error;
  return (
    typeof cause === "object" &&
    cause !== null &&
    (cause as { code?: unknown }).code === LOCK_NOT_AVAILABLE
  );
}

/**
 * Runs `fn` while holding the provider's advisory lock, so a scan never
 * publishes a snapshot taken while operations were changing the platform
 * (and two workers never execute the same batch). The lock lives as long
 * as the transaction handed to `run`.
 *
 * `try` gives up immediately when the lock is taken; `wait` waits up to
 * `timeoutMs`.
 */
export async function withProviderLock<T>(
  provider: AccessProviderKey,
  mode: { kind: "try" } | { kind: "wait"; timeoutMs: number },
  run: (tx: Transaction) => Promise<T>,
): Promise<LockResult<T>> {
  const key = sql`hashtext(${`access:${provider}`})`;
  try {
    return await db.transaction(async (tx) => {
      if (mode.kind === "try") {
        const [row] = await tx.execute<{ locked: boolean }>(
          sql`SELECT pg_try_advisory_xact_lock(${key}) AS locked`,
        );
        if (!row.locked) {
          return { acquired: false } as const;
        }
      } else {
        await tx.execute(
          sql.raw(`SET LOCAL lock_timeout = ${Math.round(mode.timeoutMs)}`),
        );
        await tx.execute(sql`SELECT pg_advisory_xact_lock(${key})`);
        await tx.execute(sql`SET LOCAL lock_timeout = 0`);
      }
      return { acquired: true, value: await run(tx) } as const;
    });
  } catch (error) {
    if (isLockTimeout(error)) {
      return { acquired: false };
    }
    throw error;
  }
}
