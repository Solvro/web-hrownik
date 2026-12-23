import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { retryOnSerializationFailure } from "@/lib/access/retry";

const serialization = () => Object.assign(new Error("x"), { code: "40001" });
const wrapped = () =>
  Object.assign(new Error("Failed query"), { cause: serialization() });

describe("retryOnSerializationFailure", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("retries wrapped and direct 40001 errors", async () => {
    const run = vi
      .fn()
      .mockRejectedValueOnce(wrapped())
      .mockRejectedValueOnce(serialization())
      .mockResolvedValue("ok");
    const result = retryOnSerializationFailure(run);
    await vi.runAllTimersAsync();
    await expect(result).resolves.toBe("ok");
    expect(run).toHaveBeenCalledTimes(3);
  });

  it("gives up after 8 attempts", async () => {
    const run = vi.fn().mockRejectedValue(wrapped());
    const result = retryOnSerializationFailure(run).catch(
      (error: unknown) => error,
    );
    await vi.runAllTimersAsync();
    expect(await result).toBeInstanceOf(Error);
    expect(run).toHaveBeenCalledTimes(8);
  });

  it("does not retry other errors", async () => {
    const run = vi.fn().mockRejectedValue(new Error("boom"));
    await expect(retryOnSerializationFailure(run)).rejects.toThrow("boom");
    expect(run).toHaveBeenCalledTimes(1);
  });
});
