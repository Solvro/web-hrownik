import { afterEach, describe, expect, it, vi } from "vitest";

import { sendDataChangedNotifications } from "@/lib/publishing/notify";

import { createFakeGithub } from "../fixtures/fake-github";

describe("sendDataChangedNotifications", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("calls the website with the secret and dispatches the docs build", async () => {
    const github = createFakeGithub(() => ({ status: 204 }));
    const send = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response(null, { status: 200 }));

    await sendDataChangedNotifications(
      {
        website: { url: "https://web.example/revalidate", secret: "s3cret" },
        docsRepository: "Solvro/docs",
      },
      {
        send,
        getGithubClient: vi
          .fn()
          .mockResolvedValue({ octokit: github.octokit, org: "Solvro" }),
      },
    );

    expect(send).toHaveBeenCalledOnce();
    expect(send.mock.calls[0][1]).toMatchObject({
      method: "POST",
      headers: { authorization: "Bearer s3cret" },
    });
    expect(github.calls).toMatchObject([
      { method: "POST", body: { event_type: "hrownik-data-changed" } },
    ]);
    expect(github.calls[0].url.pathname).toBe("/repos/Solvro/docs/dispatches");
  });

  it("does nothing when unset and only logs failures", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => null);
    const send = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response(null, { status: 500 }));
    const getGithubClient = vi.fn().mockResolvedValue(null);

    await sendDataChangedNotifications(
      { website: null, docsRepository: null },
      { send, getGithubClient },
    );
    expect(send).not.toHaveBeenCalled();
    expect(getGithubClient).not.toHaveBeenCalled();

    await sendDataChangedNotifications(
      {
        website: { url: "https://web.example/revalidate", secret: "s" },
        docsRepository: "Solvro/docs",
      },
      { send, getGithubClient },
    );
    expect(warn).toHaveBeenCalledTimes(2);
  });
});
