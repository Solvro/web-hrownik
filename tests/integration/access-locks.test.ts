import { afterEach, describe, expect, it, vi } from "vitest";

import { db } from "@/db";
import { withProviderLock } from "@/lib/access/locks";

type Reserved = Awaited<ReturnType<typeof db.$client.reserve>>;
type Query = (strings: TemplateStringsArray, ...values: never[]) => unknown;

/** Makes queries matching `fails` throw, as if the connection misbehaved. */
function failQueries(fails: RegExp) {
  const original = db.$client.reserve.bind(db.$client);
  return vi.spyOn(db.$client, "reserve").mockImplementation((async () => {
    const connection = await original();
    const wrapped = ((strings: TemplateStringsArray, ...values: never[]) =>
      fails.test(strings.join("?"))
        ? Promise.reject(new Error("unlock failed"))
        : (connection as unknown as Query)(
            strings,
            ...values,
          )) as unknown as Reserved;
    wrapped.release = () => {
      connection.release();
    };
    return wrapped;
  }) as unknown as typeof db.$client.reserve);
}

async function lockIsFree() {
  const result = await withProviderLock("discord", 0, async () => {
    await Promise.resolve();
  });
  return result.acquired;
}

async function failingRun() {
  await Promise.resolve();
  throw new Error("run failed");
}

describe("withProviderLock", () => {
  afterEach(() => vi.restoreAllMocks());

  it("rethrows the run error and frees the lock when unlock fails", async () => {
    failQueries(/pg_advisory_unlock\(/u);
    await expect(withProviderLock("discord", 0, failingRun)).rejects.toThrow(
      "run failed",
    );
    vi.restoreAllMocks();
    expect(await lockIsFree()).toBe(true);
  });

  it("discards the connection when every unlock attempt fails", async () => {
    failQueries(/pg_advisory_unlock/u);
    await expect(withProviderLock("discord", 0, failingRun)).rejects.toThrow(
      "run failed",
    );
    vi.restoreAllMocks();
    expect(await lockIsFree()).toBe(true);
  });
});
