import { RequestError } from "@octokit/request-error";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { db } from "@/db";
import {
  executeGithubOperation,
  readGithubLiveState,
  toFailure,
} from "@/lib/access/providers/github-execute";
import type { ExecutableOperation } from "@/lib/access/providers/types";
import * as githubOrg from "@/lib/integrations/github-org";
import { GithubTargetMissingError } from "@/lib/integrations/github-org";
import { GithubRateLimitError } from "@/lib/integrations/github-rate-limit";

vi.mock("@/db", () => ({
  db: {
    query: {
      projectRepository: { findFirst: vi.fn() },
      accessTarget: {
        findFirst: vi.fn().mockResolvedValue({
          label: "KN Solvro",
          metadata: { slug: "kn-solvro" },
        }),
      },
    },
  },
}));

vi.mock("@/lib/integrations/github", () => ({
  getGithubOrgName: () => "Solvro",
}));

vi.mock("@/lib/integrations/github-org", async (importOriginal) => {
  const original =
    await importOriginal<typeof import("@/lib/integrations/github-org")>();
  const replaced = Object.fromEntries(
    Object.entries(original)
      .filter(
        ([name, value]) => typeof value === "function" && /^[a-z]/.test(name),
      )
      .map(([name]) => [name, vi.fn()]),
  );
  return { ...original, ...replaced };
});

const client = vi.mocked(githubOrg);

function operation(
  overrides: Partial<ExecutableOperation> = {},
): ExecutableOperation {
  return {
    id: "op-1",
    attempt: 1,
    actual: null,
    provider: "github",
    kind: "invite",
    target: { provider: "github", kind: "github_org", id: "Solvro" },
    account: {
      accountId: "acc",
      externalId: "10",
      handle: "stale-login",
      displayName: null,
    },
    memberId: "m1",
    level: null,
    previousLevel: null,
    grantee: null,
    precondition: null,
    requires: "board",
    reasons: [],
    ...overrides,
  };
}

const team = (overrides: Partial<ExecutableOperation> = {}) =>
  operation({
    kind: "add",
    level: "member",
    target: { provider: "github", kind: "github_team", id: "5" },
    ...overrides,
  });

function request(status: number, data: unknown = {}) {
  return new RequestError("error", status, {
    request: { method: "PUT", url: "https://api.github.com/x", headers: {} },
    response: { status, url: "", headers: {}, data },
  });
}

function resetClient() {
  vi.resetAllMocks();
  vi.mocked(db.query.accessTarget.findFirst).mockResolvedValue({
    id: "target",
    provider: "github",
    kind: "github_team",
    externalId: "5",
    label: "KN Solvro",
    parentExternalId: null,
    metadata: { slug: "kn-solvro" },
    manageable: true,
    delegationDisabled: false,
    deletedAt: null,
    seenAt: null,
  });
  client.getGithubUserById.mockResolvedValue({
    id: 10,
    login: "fresh-login",
    avatarUrl: "",
  });
}

describe("executeGithubOperation", () => {
  beforeEach(resetClient);

  it("invites by numeric id and records the invitation", async () => {
    client.inviteToOrg.mockResolvedValue({
      alreadyDone: false,
      invitationId: 77,
      createdAt: new Date("2026-06-01T00:00:00Z"),
    });

    const result = await executeGithubOperation(operation());

    expect(client.inviteToOrg).toHaveBeenCalledWith(10);
    expect(result).toEqual({
      status: "succeeded",
      membership: {
        state: "invited",
        externalRef: "77",
        expiresAt: new Date("2026-06-08T00:00:00Z"),
      },
    });
  });

  it("is idempotent when the person is already a member or invited", async () => {
    client.inviteToOrg.mockResolvedValue({ alreadyDone: true });
    client.getOrgMembershipDetails.mockResolvedValueOnce({
      state: "active",
      role: "member",
    });
    expect(await executeGithubOperation(operation())).toMatchObject({
      status: "succeeded",
      membership: { state: "member" },
    });

    client.getOrgMembershipDetails.mockResolvedValueOnce({
      state: "pending",
      role: "member",
    });
    client.listOrgInvitations.mockResolvedValue([
      {
        id: 5,
        inviteeLogin: "Fresh-Login",
        email: null,
        role: "direct_member",
        createdAt: new Date(),
        expiresAt: new Date("2026-06-08T00:00:00Z"),
      },
    ]);
    expect(await executeGithubOperation(operation())).toMatchObject({
      status: "succeeded",
      membership: { state: "invited", externalRef: "5" },
    });
  });

  it("cancels by invitation id, or by membership when the id is unknown", async () => {
    client.cancelOrgInvitation.mockResolvedValue({ alreadyDone: false });
    await executeGithubOperation(
      operation({
        kind: "cancel_invite",
        actual: {
          accountId: "acc",
          target: { provider: "github", kind: "github_org", id: "Solvro" },
          state: "invited",
          level: null,
          externalRef: "77",
          expiresAt: null,
          detail: null,
        },
      }),
    );
    expect(client.cancelOrgInvitation).toHaveBeenCalledWith(77);

    client.getOrgMembershipDetails.mockResolvedValue({
      state: "pending",
      role: "member",
    });
    client.removeOrgMember.mockResolvedValue({ alreadyDone: false });
    await executeGithubOperation(operation({ kind: "cancel_invite" }));
    expect(client.removeOrgMember).toHaveBeenCalledWith("fresh-login");
  });

  it("withdraws a pending invitation whose stored id is missing or outdated", async () => {
    client.getOrgMembershipDetails.mockResolvedValue({
      state: "pending",
      role: "member",
    });
    client.removeOrgMember.mockResolvedValue({ alreadyDone: false });
    // Gone on GitHub: the invitation was sent again since the last scan.
    client.cancelOrgInvitation.mockResolvedValue({ alreadyDone: true });

    for (const externalRef of [null, "77"]) {
      client.removeOrgMember.mockClear();
      await executeGithubOperation(
        operation({
          kind: "cancel_invite",
          actual: {
            accountId: "acc",
            target: { provider: "github", kind: "github_org", id: "Solvro" },
            state: "invited",
            level: null,
            externalRef,
            expiresAt: null,
            detail: null,
          },
        }),
      );
      expect(client.removeOrgMember).toHaveBeenCalledWith("fresh-login");
    }
    expect(client.cancelOrgInvitation).toHaveBeenCalledTimes(1);
  });

  it("finds a re-sent e-mail invitation by its address", async () => {
    client.listOrgInvitations.mockResolvedValue([
      {
        id: 88,
        inviteeLogin: null,
        email: "Jan@Example.com",
        role: "direct_member",
        createdAt: new Date(),
        expiresAt: new Date("2026-06-08T00:00:00Z"),
      },
    ]);
    client.cancelOrgInvitation
      .mockResolvedValueOnce({ alreadyDone: true })
      .mockResolvedValueOnce({ alreadyDone: false });
    const cancel = operation({
      kind: "cancel_invite",
      account: {
        accountId: "acc",
        externalId: "email:jan@example.com",
        handle: null,
        displayName: "jan@example.com",
      },
      actual: {
        accountId: "acc",
        target: { provider: "github", kind: "github_org", id: "Solvro" },
        state: "invited",
        level: null,
        externalRef: "77",
        expiresAt: null,
        detail: null,
      },
    });

    expect(await executeGithubOperation(cancel)).toEqual({
      status: "succeeded",
    });
    expect(client.cancelOrgInvitation).toHaveBeenLastCalledWith(88);

    client.listOrgInvitations.mockResolvedValue([]);
    client.cancelOrgInvitation.mockResolvedValue({ alreadyDone: true });
    expect(await executeGithubOperation(cancel)).toMatchObject({
      detail: "Zaproszenia już nie ma.",
    });
  });

  it("removes members using their current login", async () => {
    client.getOrgMembershipDetails.mockResolvedValue({
      state: "active",
      role: "member",
    });
    client.removeOrgMember.mockResolvedValue({ alreadyDone: false });

    const result = await executeGithubOperation(
      operation({ kind: "remove_from_platform" }),
    );

    expect(result.status).toBe("succeeded");
    expect(client.removeOrgMember).toHaveBeenCalledWith("fresh-login");
  });

  it("treats a gone account or membership as already removed", async () => {
    client.getOrgMembershipDetails.mockResolvedValue(null);
    expect(
      await executeGithubOperation(operation({ kind: "remove_from_platform" })),
    ).toMatchObject({ status: "succeeded" });

    client.getGithubUserById.mockResolvedValue(null);
    expect(
      await executeGithubOperation(operation({ kind: "remove_from_platform" })),
    ).toMatchObject({ status: "succeeded" });
    expect(client.removeOrgMember).not.toHaveBeenCalled();
  });

  it("never removes an owner", async () => {
    client.getOrgMembershipDetails.mockResolvedValue({
      state: "active",
      role: "admin",
    });

    const result = await executeGithubOperation(
      operation({ kind: "remove_from_platform" }),
    );

    expect(result).toMatchObject({ status: "failed", retryable: false });
    expect(client.removeOrgMember).not.toHaveBeenCalled();
  });

  it("adds to a team by slug with the requested level", async () => {
    client.setTeamMembership.mockResolvedValue({ state: "active" });

    const result = await executeGithubOperation(team({ level: "maintainer" }));

    expect(client.setTeamMembership).toHaveBeenCalledWith(
      "kn-solvro",
      "fresh-login",
      "maintainer",
    );
    expect(result).toEqual({
      status: "succeeded",
      membership: { state: "member", level: "maintainer" },
    });
  });

  it("reports the org invitation a team grant to a non-member creates", async () => {
    client.setTeamMembership.mockResolvedValue({ state: "pending" });
    client.listOrgInvitations.mockResolvedValue([
      {
        id: 9,
        inviteeLogin: "fresh-login",
        email: null,
        role: "direct_member",
        createdAt: new Date(),
        expiresAt: new Date("2026-06-08T00:00:00Z"),
      },
    ]);

    const result = await executeGithubOperation(team());

    expect(result).toMatchObject({
      status: "succeeded",
      membership: { state: "invited", level: "member" },
      memberships: [
        {
          target: { kind: "github_org", id: "Solvro" },
          update: {
            state: "invited",
            externalRef: "9",
            expiresAt: new Date("2026-06-08T00:00:00Z"),
          },
        },
      ],
    });
  });

  it("does not remove someone who accepted the invitation meanwhile", async () => {
    client.getOrgMembershipDetails.mockResolvedValue({
      state: "active",
      role: "member",
    });

    const result = await executeGithubOperation(
      operation({ kind: "cancel_invite" }),
    );

    expect(result).toMatchObject({
      status: "succeeded",
      detail: "Zaproszenie zostało już przyjęte.",
    });
    expect(client.removeOrgMember).not.toHaveBeenCalled();
    expect(
      await readGithubLiveState(operation({ kind: "cancel_invite" })),
    ).toBe("applied");
  });

  it("fails an invite that was already done when the account is gone", async () => {
    client.inviteToOrg.mockResolvedValue({ alreadyDone: true });
    client.getGithubUserById.mockResolvedValue(null);

    expect(await executeGithubOperation(operation())).toMatchObject({
      status: "failed",
      retryable: false,
    });
  });

  it("retries a team call with the current slug after a rename", async () => {
    client.setTeamMembership
      .mockRejectedValueOnce(new GithubTargetMissingError("team", "kn-solvro"))
      .mockResolvedValueOnce({ state: "active" });
    client.listOrgTeams.mockResolvedValue([
      {
        id: 5,
        nodeId: "n",
        slug: "kn-solvro-2",
        name: "KN Solvro",
        privacy: "closed",
        parentId: null,
      },
    ]);

    const result = await executeGithubOperation(team());

    expect(result.status).toBe("succeeded");
    expect(client.setTeamMembership).toHaveBeenLastCalledWith(
      "kn-solvro-2",
      "fresh-login",
      "member",
    );
  });

  it("removes team membership", async () => {
    client.removeTeamMembership.mockResolvedValue({ alreadyDone: false });

    expect(
      await executeGithubOperation(team({ kind: "remove", level: null })),
    ).toMatchObject({ status: "succeeded" });
    expect(client.removeTeamMembership).toHaveBeenCalledWith(
      "kn-solvro",
      "fresh-login",
    );
  });

  it("maps failures to retryable and permanent Polish results", async () => {
    client.inviteToOrg.mockRejectedValue(new GithubRateLimitError(90_000));
    expect(await executeGithubOperation(operation())).toMatchObject({
      status: "failed",
      retryable: true,
      retryAfterMs: 90_000,
      error: expect.stringContaining("ogranicza liczbę zapytań") as unknown,
    });

    client.inviteToOrg.mockRejectedValue(
      request(422, {
        message: "Validation Failed",
        errors: [{ message: "needs two-factor authentication" }],
      }),
    );
    expect(await executeGithubOperation(operation())).toMatchObject({
      status: "failed",
      retryable: false,
      error: expect.stringContaining("2FA") as unknown,
    });

    client.listOrgTeams.mockResolvedValue([]);
    client.setTeamMembership.mockRejectedValue(
      new GithubTargetMissingError("team", "kn-solvro"),
    );
    expect(await executeGithubOperation(team())).toMatchObject({
      status: "failed",
      retryable: false,
      error: "Zespół „kn-solvro” nie istnieje już na GitHubie.",
    });
  });

  it("never grants admin on a repository", async () => {
    client.getRepoById.mockResolvedValue({
      id: 42,
      fullName: "Solvro/app",
      archived: false,
    });
    vi.mocked(db.query.projectRepository.findFirst).mockResolvedValue({
      githubRepoFullName: "Solvro/app",
    } as Awaited<ReturnType<typeof db.query.projectRepository.findFirst>>);

    expect(
      await executeGithubOperation(
        operation({
          kind: "set_target_permission",
          level: "admin",
          account: null,
          target: { provider: "github", kind: "github_repo", id: "42" },
          grantee: { provider: "github", kind: "github_team", id: "5" },
        }),
      ),
    ).toMatchObject({ status: "failed", retryable: false });
    expect(client.setTeamRepoPermission).not.toHaveBeenCalled();
  });
});

describe("toFailure", () => {
  it("treats permission errors as permanent and server errors as retryable", () => {
    expect(toFailure(request(403))).toMatchObject({ retryable: false });
    expect(toFailure(request(502))).toMatchObject({ retryable: true });
    expect(toFailure(new Error("boom"))).toMatchObject({ retryable: true });
  });
});

describe("readGithubLiveState", () => {
  beforeEach(resetClient);

  it("recognises removals and team changes that are already applied", async () => {
    client.getOrgMembershipDetails.mockResolvedValue(null);
    expect(
      await readGithubLiveState(operation({ kind: "remove_from_platform" })),
    ).toBe("applied");

    client.getTeamMembership.mockResolvedValue({
      state: "active",
      role: "member",
    });
    expect(await readGithubLiveState(team())).toBe("applied");
    expect(await readGithubLiveState(team({ level: "maintainer" }))).toBe(
      "not_applied",
    );
  });

  it("falls back to unknown instead of failing", async () => {
    client.getOrgMembershipDetails.mockRejectedValue(new Error("down"));

    expect(
      await readGithubLiveState(operation({ kind: "remove_from_platform" })),
    ).toBe("unknown");
    expect(await readGithubLiveState(operation())).toBe("unknown");
  });
});
