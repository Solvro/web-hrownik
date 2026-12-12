import { describe, expect, it, vi } from "vitest";

import {
  getGithubAppClient,
  getGithubOrgClient,
} from "@/lib/integrations/github";
import {
  GithubTargetMissingError,
  cancelOrgInvitation,
  createOrgTeam,
  getGithubUserById,
  getGithubUserByLogin,
  getGithubUserNames,
  getInstallationHealth,
  getOrgMembership,
  getRepoById,
  inviteToOrg,
  listFailedOrgInvitations,
  listOrgInvitations,
  listOrgMembers,
  listRepoDirectCollaborators,
  listTeamImmediateMembers,
  listTeamRepos,
  removeOrgMember,
  removeTeamMembership,
  removeTeamRepo,
  setTeamMembership,
  setTeamRepoPermission,
} from "@/lib/integrations/github-org";
import { GithubRateLimitError } from "@/lib/integrations/github-rate-limit";

import { createFakeGithub } from "../fixtures/fake-github";
import type { FakeGithub, FakeHandler } from "../fixtures/fake-github";

vi.mock("@/lib/integrations/github", () => ({
  getGithubOrgClient: vi.fn(),
  getGithubAppClient: vi.fn(),
}));

function createFake(handler: FakeHandler): FakeGithub {
  const fake = createFakeGithub(handler);
  vi.mocked(getGithubOrgClient).mockResolvedValue({
    octokit: fake.octokit,
    org: "acme",
  });
  vi.mocked(getGithubAppClient).mockReturnValue({
    octokit: fake.octokit,
    org: "acme",
  });
  return fake;
}

function nextLink(url: URL, page: number): string {
  const next = new URL(url);
  next.searchParams.set("page", String(page));
  return `<${next.toString()}>; rel="next"`;
}

function user(id: number, login: string) {
  return { id, login, avatar_url: `https://a/${login}`, type: "User" };
}

function edge(id: number, login: string, role: "MEMBER" | "MAINTAINER") {
  return { role, node: { databaseId: id, login } };
}

const notFound = { status: 404, body: { message: "Not Found" } };

describe("getInstallationHealth", () => {
  it("maps permissions, selection, events and suspension", async () => {
    createFake(() => ({
      body: {
        id: 77,
        permissions: { members: "write", metadata: "read" },
        repository_selection: "selected",
        events: ["push", "repository"],
        suspended_at: "2026-02-03T04:05:06Z",
      },
    }));
    expect(await getInstallationHealth()).toEqual({
      installationId: 77,
      permissions: { members: "write", metadata: "read" },
      repositorySelection: "selected",
      events: ["push", "repository"],
      suspendedAt: new Date("2026-02-03T04:05:06Z"),
    });
  });

  it("reports an active installation as not suspended", async () => {
    createFake(() => ({
      body: {
        id: 1,
        permissions: {},
        repository_selection: "all",
        events: [],
        suspended_at: null,
      },
    }));
    const health = await getInstallationHealth();
    expect(health.suspendedAt).toBeNull();
  });
});

describe("listOrgMembers", () => {
  it("paginates, maps roles and keeps the first sighting on duplicates", async () => {
    createFake((url) => {
      const role = url.searchParams.get("role");
      const page = Number(url.searchParams.get("page") ?? "1");
      if (role === "admin") {
        return { body: [user(1, "root")] };
      }
      if (page === 1) {
        return {
          body: [user(1, "root"), user(2, "alice")],
          headers: { link: nextLink(url, 2) },
        };
      }
      return { body: [{ ...user(3, "bot"), type: "Bot" }] };
    });

    expect(await listOrgMembers()).toEqual([
      {
        id: 1,
        login: "root",
        avatarUrl: "https://a/root",
        type: "User",
        role: "admin",
      },
      {
        id: 2,
        login: "alice",
        avatarUrl: "https://a/alice",
        type: "User",
        role: "member",
      },
      {
        id: 3,
        login: "bot",
        avatarUrl: "https://a/bot",
        type: "Bot",
        role: "member",
      },
    ]);
  });
});

describe("getOrgMembership", () => {
  it("returns the state, or null on 404", async () => {
    createFake(() => ({ body: { state: "pending" } }));
    expect(await getOrgMembership("bob")).toBe("pending");
    createFake(() => ({ body: { state: "active" } }));
    expect(await getOrgMembership("bob")).toBe("active");
    createFake(() => notFound);
    expect(await getOrgMembership("bob")).toBeNull();
  });
});

describe("invitations", () => {
  it("computes expiry as created + 7 days", async () => {
    createFake(() => ({
      body: [
        {
          id: 9,
          login: "bob",
          email: null,
          role: "direct_member",
          created_at: "2026-01-01T00:00:00Z",
        },
      ],
    }));
    const [invitation] = await listOrgInvitations();
    expect(invitation.expiresAt.toISOString()).toBe("2026-01-08T00:00:00.000Z");
    expect(invitation.inviteeLogin).toBe("bob");
  });

  it("maps failed invitations", async () => {
    createFake(() => ({
      body: [
        {
          id: 3,
          login: "eve",
          email: null,
          failed_at: "2026-03-01T10:00:00Z",
          failed_reason: "Invitation expired",
        },
        { id: 4, login: null, email: "x@y.z" },
      ],
    }));
    expect(await listFailedOrgInvitations()).toEqual([
      {
        id: 3,
        inviteeLogin: "eve",
        email: null,
        failedAt: new Date("2026-03-01T10:00:00Z"),
        failedReason: "Invitation expired",
      },
      {
        id: 4,
        inviteeLogin: null,
        email: "x@y.z",
        failedAt: null,
        failedReason: null,
      },
    ]);
  });
});

describe("inviteToOrg", () => {
  it("sends invitee_id and returns the created invitation", async () => {
    const fake = createFake(() => ({
      status: 201,
      body: { id: 55, created_at: "2026-01-01T00:00:00Z" },
    }));
    expect(await inviteToOrg(42)).toEqual({
      alreadyDone: false,
      invitationId: 55,
      createdAt: new Date("2026-01-01T00:00:00Z"),
    });
    expect(fake.calls[0]?.body).toEqual({ invitee_id: 42 });
  });

  it("treats 422 already-a-member as success", async () => {
    createFake(() => ({
      status: 422,
      body: {
        message: "Validation Failed",
        errors: [{ message: "Invitee is already a part of this organization" }],
      },
    }));
    expect(await inviteToOrg(42)).toEqual({ alreadyDone: true });
  });

  it("rethrows other 422 errors", async () => {
    createFake(() => ({
      status: 422,
      body: { message: "Validation Failed", errors: [{ message: "Nope" }] },
    }));
    await expect(inviteToOrg(42)).rejects.toMatchObject({ status: 422 });
  });

  it("defers when GitHub reports the invitation rate limit", async () => {
    createFake(() => ({
      status: 403,
      body: { message: "You are over invitation rate limit" },
    }));
    const error: unknown = await inviteToOrg(42).catch(
      (error_: unknown) => error_,
    );
    expect(error).toBeInstanceOf(GithubRateLimitError);
    expect((error as GithubRateLimitError).retryAfterMs).toBe(3_600_000);
  });
});

describe("removals", () => {
  it("removes via the memberships endpoint", async () => {
    const fake = createFake(() => ({ status: 204 }));
    expect(await removeOrgMember("alice")).toEqual({ alreadyDone: false });
    expect(fake.calls[0]).toMatchObject({ method: "DELETE" });
    expect(fake.calls[0]?.url.pathname).toBe("/orgs/acme/memberships/alice");
  });

  it("treats 404 on member removal and invitation cancel as already done", async () => {
    createFake(() => notFound);
    expect(await removeOrgMember("ghost")).toEqual({ alreadyDone: true });
    expect(await cancelOrgInvitation(5)).toEqual({ alreadyDone: true });
  });

  it("rethrows non-404 errors", async () => {
    createFake(() => ({ status: 500, body: { message: "boom" } }));
    await expect(removeOrgMember("alice")).rejects.toMatchObject({
      status: 500,
    });
  });

  it("is already done when the team exists but the membership does not", async () => {
    createFake((url) =>
      url.pathname.includes("/memberships/") ? notFound : { body: { id: 1 } },
    );
    expect(await removeTeamMembership("core", "alice")).toEqual({
      alreadyDone: true,
    });
  });

  it("throws a typed error when the team itself is missing", async () => {
    createFake(() => notFound);
    const error: unknown = await removeTeamMembership("gone", "alice").catch(
      (error_: unknown) => error_,
    );
    expect(error).toBeInstanceOf(GithubTargetMissingError);
    expect(error).toMatchObject({ kind: "team", target: "gone" });
  });

  it("distinguishes a missing repo on team repo removal", async () => {
    createFake((url) =>
      url.pathname === "/repos/acme/old" || url.pathname.endsWith("/acme/old")
        ? notFound
        : url.pathname.startsWith("/orgs/acme/teams/core/repos")
          ? notFound
          : { body: { id: 1 } },
    );
    await expect(removeTeamRepo("core", "acme", "old")).rejects.toMatchObject({
      kind: "repo",
      target: "acme/old",
    });
  });

  it("is already done when both team and repo exist", async () => {
    createFake((url) =>
      url.pathname.startsWith("/orgs/acme/teams/core/repos")
        ? notFound
        : { body: { id: 1 } },
    );
    expect(await removeTeamRepo("core", "acme", "app")).toEqual({
      alreadyDone: true,
    });
  });
});

describe("teams", () => {
  it("returns pending state for non-members", async () => {
    const fake = createFake(() => ({
      body: { state: "pending", role: "member" },
    }));
    expect(await setTeamMembership("core", "newbie", "maintainer")).toEqual({
      state: "pending",
    });
    expect(fake.calls[0]?.body).toEqual({ role: "maintainer" });
  });

  it("reports a missing team instead of a false success", async () => {
    createFake(() => notFound);
    await expect(
      setTeamMembership("gone", "a", "member"),
    ).rejects.toMatchObject({ kind: "team" });
    await expect(
      setTeamRepoPermission("gone", "acme", "app", "push"),
    ).rejects.toBeInstanceOf(GithubTargetMissingError);
  });

  it("reports a missing user when the team exists", async () => {
    createFake((url) =>
      url.pathname.includes("/memberships/") ? notFound : { body: { id: 1 } },
    );
    await expect(
      setTeamMembership("core", "nobody", "member"),
    ).rejects.toMatchObject({ kind: "user", target: "nobody" });
  });

  it("maps legacy role names and picks the highest permission", async () => {
    createFake(() => ({
      body: [
        {
          id: 1,
          full_name: "acme/a",
          role_name: "maintain",
          permissions: {
            admin: false,
            maintain: true,
            push: true,
            triage: true,
            pull: true,
          },
        },
        {
          id: 2,
          full_name: "acme/b",
          role_name: "write",
          permissions: {},
        },
        { id: 3, full_name: "acme/c", role_name: "read", permissions: {} },
      ],
    }));
    expect(await listTeamRepos("core")).toEqual([
      { id: 1, fullName: "acme/a", permission: "maintain" },
      { id: 2, fullName: "acme/b", permission: "push" },
      { id: 3, fullName: "acme/c", permission: "pull" },
    ]);
  });

  it("creates a team", async () => {
    createFake(() => ({
      status: 201,
      body: {
        id: 5,
        node_id: "T_5",
        slug: "core",
        name: "Core",
        privacy: "closed",
        parent: { id: 2 },
      },
    }));
    expect(
      await createOrgTeam({ name: "Core", parentTeamId: 2, privacy: "closed" }),
    ).toEqual({
      id: 5,
      nodeId: "T_5",
      slug: "core",
      name: "Core",
      privacy: "closed",
      parentId: 2,
      alreadyDone: false,
    });
  });

  it("returns the existing team when the name is taken", async () => {
    const fake = createFake((url, init) =>
      init.method === "POST"
        ? {
            status: 422,
            body: {
              message: "Validation Failed",
              errors: [
                { resource: "Team", code: "already_exists", field: "name" },
              ],
            },
          }
        : {
            body: {
              id: 5,
              node_id: "T_5",
              slug: url.pathname.split("/").pop(),
              name: "Zespół Łączności",
              privacy: "closed",
              parent: null,
            },
          },
    );
    const team = await createOrgTeam({
      name: "Zespół Łączności",
      privacy: "closed",
    });
    expect(team).toMatchObject({ id: 5, alreadyDone: true, parentId: null });
    expect(fake.calls[1]?.url.pathname).toBe(
      "/orgs/acme/teams/zespol-lacznosci",
    );
  });
});

describe("listRepoDirectCollaborators", () => {
  it("asks only for direct affiliation", async () => {
    const fake = createFake(() => ({
      body: [
        {
          ...user(1, "alice"),
          role_name: "write",
          permissions: { pull: true, push: true },
        },
      ],
    }));
    expect(await listRepoDirectCollaborators("acme", "app")).toEqual([
      { id: 1, login: "alice", permission: "push" },
    ]);
    expect(fake.calls[0]?.url.searchParams.get("affiliation")).toBe("direct");
  });
});

describe("lookups", () => {
  it("returns null for missing users and repos", async () => {
    createFake(() => notFound);
    expect(await getGithubUserById(1)).toBeNull();
    expect(await getGithubUserByLogin("ghost")).toBeNull();
    expect(await getRepoById(1)).toBeNull();
  });

  it("maps found users and repos", async () => {
    createFake((url) =>
      url.pathname.startsWith("/repositories/")
        ? { body: { id: 8, full_name: "acme/renamed", archived: true } }
        : { body: user(7, "alice") },
    );
    const expected = { id: 7, login: "alice", avatarUrl: "https://a/alice" };
    expect(await getGithubUserById(7)).toEqual({ ...expected, type: "User" });
    expect(await getGithubUserByLogin("alice")).toEqual(expected);
    expect(await getRepoById(8)).toEqual({
      id: 8,
      fullName: "acme/renamed",
      archived: true,
    });
  });
});

describe("listTeamImmediateMembers", () => {
  it("batches teams by node id, paginates and flags missing teams", async () => {
    const fake = createFake((_url, _init, body) => {
      const { variables } = body as {
        variables: Record<string, string | null>;
      };
      const data: Record<string, unknown> = {};
      for (const key of Object.keys(variables)) {
        if (!key.startsWith("n")) {
          continue;
        }
        const index = key.slice(1);
        const nodeId = variables[key];
        const cursor = variables[`c${index}`];
        if (nodeId === "T_big" && cursor === null) {
          data[`t${index}`] = {
            members: {
              edges: [edge(1, "a", "MAINTAINER")],
              pageInfo: { hasNextPage: true, endCursor: "CUR1" },
            },
          };
        } else if (nodeId === "T_big") {
          data[`t${index}`] = {
            members: {
              edges: [edge(2, "b", "MEMBER")],
              pageInfo: { hasNextPage: false, endCursor: null },
            },
          };
        } else if (nodeId === "T_gone") {
          data[`t${index}`] = null;
        } else {
          data[`t${index}`] = {
            members: {
              edges: [],
              pageInfo: { hasNextPage: false, endCursor: null },
            },
          };
        }
      }
      return { body: { data } };
    });

    const result = await listTeamImmediateMembers([
      { id: 1, nodeId: "T_big" },
      { id: 2, nodeId: "T_empty" },
      { id: 3, nodeId: "T_gone" },
    ]);

    expect(result.get(1)).toEqual([
      { userId: 1, login: "a", role: "maintainer" },
      { userId: 2, login: "b", role: "member" },
    ]);
    // An existing empty team is distinguishable from a missing one.
    expect(result.get(2)).toEqual([]);
    expect(result.get(3)).toBeNull();
    expect(fake.calls).toHaveLength(2);
    const second = fake.calls[1]?.body as { variables: Record<string, string> };
    expect(second.variables).toMatchObject({ n0: "T_big", c0: "CUR1" });
  });
});

const profileAccount = (id: number) => ({
  externalId: String(id),
  handle: `user-${String(id)}`,
  isBot: false,
});

describe("getGithubUserNames", () => {
  it("batches profiles, deduplicates ids and skips bots and email invitations", async () => {
    const fake = createFake((_url, _init, body) => {
      const request = body as {
        query: string;
        variables: Record<string, string>;
      };
      expect(request.query).toContain("databaseId name");
      return {
        body: {
          data: Object.fromEntries(
            Object.entries(request.variables).map(([key, login]) => [
              key.replace("l", "u"),
              {
                databaseId: Number(login.replace("user-", "")),
                name: ` Name ${login} `,
              },
            ]),
          ),
        },
      };
    });
    const accounts = Array.from({ length: 103 }, (_, index) =>
      profileAccount(index + 1),
    );
    const names = await getGithubUserNames([
      ...accounts,
      profileAccount(1),
      { ...profileAccount(104), isBot: true },
      { ...profileAccount(105), handle: "dependabot[bot]" },
      { externalId: "email:a@example.com", handle: null, isBot: false },
    ]);
    expect(fake.calls).toHaveLength(3);
    expect(names.size).toBe(103);
    expect(names.get("1")).toBe("Name user-1");
    expect(names.get("103")).toBe("Name user-103");
  });

  it("does not assign a reused login's name to the old numeric id", async () => {
    createFake(() => ({
      body: {
        data: {
          u0: { databaseId: 99, name: "Someone else" },
          u1: { databaseId: 2, name: null },
          u2: null,
          u3: { databaseId: 4, name: "  " },
        },
      },
    }));
    expect(
      await getGithubUserNames([
        profileAccount(1),
        profileAccount(2),
        profileAccount(3),
        profileAccount(4),
      ]),
    ).toEqual(
      new Map([
        ["2", null],
        ["4", null],
      ]),
    );
  });

  it("keeps partial data when a profile disappeared during the scan", async () => {
    createFake(() => ({
      body: {
        data: { u0: null, u1: { databaseId: 2, name: "Anna Nowak" } },
        errors: [
          {
            type: "NOT_FOUND",
            path: ["u0"],
            message: "Could not resolve to a User",
          },
        ],
      },
    }));
    expect(
      await getGithubUserNames([profileAccount(1), profileAccount(2)]),
    ).toEqual(new Map([["2", "Anna Nowak"]]));
  });

  it("does not swallow permission errors mixed with missing users", async () => {
    createFake(() => ({
      body: {
        data: { u0: null, u1: null },
        errors: [
          { type: "NOT_FOUND", path: ["u0"], message: "User missing" },
          { type: "FORBIDDEN", path: ["u1"], message: "Denied" },
        ],
      },
    }));
    await expect(
      getGithubUserNames([profileAccount(1), profileAccount(2)]),
    ).rejects.toThrow();
  });

  it("does not call GitHub for an empty inventory", async () => {
    const fake = createFake(() => {
      throw new Error("unexpected API call");
    });
    expect(await getGithubUserNames([])).toEqual(new Map());
    expect(fake.calls).toHaveLength(0);
  });

  it("propagates failures rather than publishing partially enriched inventory", async () => {
    createFake(() => ({ status: 500, body: { message: "unavailable" } }));
    await expect(getGithubUserNames([profileAccount(1)])).rejects.toThrow();
  });
});
