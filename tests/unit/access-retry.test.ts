import { describe, expect, it, vi } from "vitest";

import { retryOnSerializationFailure } from "@/lib/access/retry";

const serialization = () => Object.assign(new Error("x"), { code: "40001" });
const wrapped = () =>
  Object.assign(new Error("Failed query"), { cause: serialization() });

describe("retryOnSerializationFailure", () => {
  it("retries wrapped and direct 40001 errors", async () => {
    const run = vi
      .fn()
      .mockRejectedValueOnce(wrapped())
      .mockRejectedValueOnce(serialization())
      .mockResolvedValue("ok");
    await expect(retryOnSerializationFailure(run)).resolves.toBe("ok");
    expect(run).toHaveBeenCalledTimes(3);
  });

  it("gives up after 3 attempts", async () => {
    const run = vi.fn().mockRejectedValue(wrapped());
    await expect(retryOnSerializationFailure(run)).rejects.toBeDefined();
    expect(run).toHaveBeenCalledTimes(3);
  });

  it("does not retry other errors", async () => {
    const run = vi.fn().mockRejectedValue(new Error("boom"));
    await expect(retryOnSerializationFailure(run)).rejects.toThrow("boom");
    expect(run).toHaveBeenCalledTimes(1);
  });
});
