import { after } from "next/server";
import { setTimeout as sleep } from "node:timers/promises";

/** Keeps running after the response; outside a request it just runs. */
function runInBackground(task: () => Promise<void>): void {
  try {
    after(task);
  } catch {
    void task();
  }
}

/**
 * Coalesces calls made within `delayMs` into one run per key, started after
 * the delay so it sees all their changes. In memory: one app instance.
 */
export function createDebouncedTask(
  run: (key: string) => Promise<void>,
  delayMs: number,
): (key: string) => void {
  const waiting = new Set<string>();
  return (key) => {
    if (waiting.has(key)) {
      return;
    }
    waiting.add(key);
    runInBackground(async () => {
      await sleep(delayMs);
      waiting.delete(key);
      try {
        await run(key);
      } catch (error) {
        console.error("[publishing] background task failed", key, error);
      }
    });
  };
}
