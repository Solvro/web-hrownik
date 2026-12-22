import { describe, expect, it, vi } from "vitest";

import { createAccessDialogStore } from "@/lib/access/dialog-store";
import { STALE_PREVIEW_MESSAGE } from "@/lib/access/messages";
import type { AccessPreview } from "@/lib/access/operations";
import { OperationError } from "@/lib/operation-error";

function preview(changes: boolean, fingerprint = "one"): AccessPreview {
  return {
    labels: { targets: {}, members: {} },
    providers: changes
      ? [{ key: "discord", fingerprint, operations: [{}], blocked: [] }]
      : [],
  } as unknown as AccessPreview;
}

const invite = {
  executions: [
    {
      queued: false,
      operations: [{ inviteUrl: "https://discord.gg/x", status: "succeeded" }],
    },
  ],
} as never;

const quiet = { executions: [] };

function setup() {
  const showError = vi.fn();
  const store = createAccessDialogStore({
    defaultApply: () => ({ discord: true }),
    warn: vi.fn(),
    showError,
  });
  const phase = () => store.getState()?.phase ?? null;
  return { store, phase, showError };
}

/** Lets pending promise callbacks run. */
async function settle() {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function submit(result: object = quiet, changes = true) {
  return {
    preview: vi.fn().mockResolvedValue(preview(changes)),
    commit: vi.fn().mockResolvedValue(result),
  };
}

describe("access dialog store", () => {
  it("resolves run with the result once the results are dismissed", async () => {
    const { store, phase } = setup();
    const onResults = vi.fn();
    const saved = store.run({ ...submit(invite), onResults });
    await settle();
    expect(phase()).toBe("review");

    await store.confirm({});
    expect(phase()).toBe("results");
    expect(onResults).toHaveBeenCalledWith(invite);

    store.dismiss();
    await expect(saved).resolves.toBe(invite);
    expect(phase()).toBeNull();
  });

  it("supersedes a diff under review", async () => {
    const { store, phase } = setup();
    const first = store.run(submit());
    await settle();
    const second = store.run(submit());
    await expect(first).resolves.toBeNull();
    await settle();
    expect(phase()).toBe("review");
    store.dismiss();
    await expect(second).resolves.toBeNull();
  });

  it("queues a new dialog behind results not dismissed yet", async () => {
    const { store, phase } = setup();
    const first = store.run(submit(invite, false));
    await settle();
    const second = store.run(submit());
    await settle();
    expect(phase()).toBe("results");

    store.dismiss();
    await expect(first).resolves.toBe(invite);
    expect(phase()).toBe("review");
    store.dismiss();
    await expect(second).resolves.toBeNull();
  });

  it("drops a diff under review when the person leaves the page", async () => {
    const { store, phase } = setup();
    const saved = store.run(submit());
    await settle();
    store.navigated();
    await expect(saved).resolves.toBeNull();
    expect(phase()).toBeNull();
  });

  it("does not open a diff for a page left while it was loading", async () => {
    const { store, phase } = setup();
    const saved = store.run(submit());
    store.navigated();
    await expect(saved).resolves.toBeNull();
    expect(phase()).toBeNull();
  });

  it("keeps results across navigation", async () => {
    const { store, phase } = setup();
    void store.run(submit(invite));
    await settle();
    await store.confirm({});
    store.navigated();
    expect(phase()).toBe("results");
  });

  it("shows the fresh diff after a stale one", async () => {
    const { store, showError } = setup();
    const options = submit();
    options.preview
      .mockResolvedValueOnce(preview(true, "old"))
      .mockResolvedValueOnce(preview(true, "new"));
    options.commit.mockRejectedValueOnce(
      new OperationError("conflict", STALE_PREVIEW_MESSAGE),
    );
    void store.run(options);
    await settle();
    await store.confirm({});

    expect(showError).toHaveBeenCalledOnce();
    expect(store.getState()).toMatchObject({
      phase: "review",
      preview: { providers: [{ fingerprint: "new" }] },
    });
  });

  it("rejects run when the commit fails after the person left", async () => {
    const { store, phase, showError } = setup();
    const failure = new Error("offline");
    const commit = Promise.withResolvers<typeof quiet>();
    const saved = store.run({
      ...submit(),
      commit: async () => commit.promise,
    });
    const outcome = saved.catch((error: unknown) => error);
    await settle();
    const confirmed = store.confirm({});
    store.navigated();
    commit.reject(failure);
    await confirmed;
    await expect(outcome).resolves.toBe(failure);
    expect(phase()).toBeNull();
    expect(showError).not.toHaveBeenCalled();
  });
});
