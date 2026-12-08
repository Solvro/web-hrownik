import { describe, expect, it } from "vitest";

import {
  buildGithubScan,
  describeFailedInvitation,
  emailAccountId,
} from "@/lib/access/providers/github-scan";
import type { GithubScanInput } from "@/lib/access/providers/github-scan";

const created = new Date("2026-06-01T10:00:00Z");

function input(overrides: Partial<GithubScanInput> = {}): GithubScanInput {
  return {
    org: "Solvro",
    members: [],
    invitations: [],
    failedInvitations: [],
    outsideCollaborators: [],
    teams: [],
    teamMembers: new Map(),
    resolvedLogins: new Map(),
    memberLogins: [],
    canManageTeams: true,
    now: created,
    ...overrides,
  };
}

function orgMember(
  id: number,
  login: string,
  role: "admin" | "member" = "member",
  type = "User",
) {
  return { id, login, avatarUrl: `https://a/${login}`, type, role };
}

function team(id: number, name: string, parentId: number | null = null) {
  return {
    id,
    nodeId: `node-${String(id)}`,
    slug: name.toLowerCase(),
    name,
    privacy: "closed" as const,
    parentId,
  };
}

function invitation(
  id: number,
  inviteeLogin: string | null,
  email: string | null = null,
) {
  return {
    id,
    inviteeLogin,
    email,
    role: "direct_member",
    createdAt: created,
    expiresAt: new Date(created.getTime() + 7 * 24 * 60 * 60 * 1000),
  };
}

function account(
  result: ReturnType<typeof buildGithubScan>,
  externalId: string,
) {
  return result.accounts.find((entry) => entry.externalId === externalId);
}

describe("buildGithubScan", () => {
  it("marks owners and bots and hints the login as authoritative", () => {
    const result = buildGithubScan(
      input({
        members: [
          orgMember(1, "boss", "admin"),
          orgMember(2, "ci", "member", "Bot"),
          orgMember(3, "Jan"),
        ],
      }),
    );

    expect(account(result, "1")).toMatchObject({ isOwner: true, isBot: false });
    expect(account(result, "2")).toMatchObject({ isBot: true, isOwner: false });
    expect(account(result, "3")?.matchHints).toEqual([
      { field: "githubUsername", value: "Jan", authoritative: true },
    ]);
    expect(
      result.memberships.map((m) => [m.accountExternalId, m.state]),
    ).toEqual([
      ["1", "member"],
      ["2", "member"],
      ["3", "member"],
    ]);
    expect(result.memberships.every((m) => m.targetId === "Solvro")).toBe(true);
  });

  it("resolves invitations by login, case-insensitively, and keeps their id and expiry", () => {
    const result = buildGithubScan(
      input({
        invitations: [invitation(9, "NewPerson")],
        resolvedLogins: new Map([
          ["newperson", { id: 40, login: "newperson", avatarUrl: "" }],
        ]),
      }),
    );

    expect(result.memberships).toEqual([
      expect.objectContaining({
        accountExternalId: "40",
        state: "invited",
        externalRef: "9",
        expiresAt: new Date("2026-06-08T10:00:00Z"),
      }),
    ]);
    expect(account(result, "40")?.handle).toBe("newperson");
  });

  it("matches an invitation to an account already known from the lists", () => {
    const result = buildGithubScan(
      input({
        members: [orgMember(5, "Known")],
        invitations: [invitation(9, "known")],
      }),
    );

    // The member wins over a stale invitation record.
    expect(result.accounts).toHaveLength(1);
    expect(result.memberships.map(({ state }) => state)).toEqual(["member"]);
  });

  it("turns e-mail only invitations into their own accounts", () => {
    const result = buildGithubScan(
      input({ invitations: [invitation(11, null, "Guest@Example.com")] }),
    );

    const id = emailAccountId("Guest@Example.com");
    expect(id).toBe("email:guest@example.com");
    expect(account(result, id)).toMatchObject({
      handle: null,
      displayName: "Guest@Example.com",
      matchHints: [
        { field: "email", value: "Guest@Example.com", authoritative: false },
      ],
    });
    expect(result.memberships[0]).toMatchObject({
      accountExternalId: id,
      state: "invited",
      externalRef: "11",
    });
  });

  it("skips invitations whose login can't be resolved and counts them", () => {
    const result = buildGithubScan(
      input({
        invitations: [invitation(1, "ghost")],
        resolvedLogins: new Map([["ghost", null]]),
      }),
    );

    expect(result.accounts).toEqual([]);
    expect(result.stats.unresolvedInvitations).toBe(1);
  });

  it("records failed invitations with a readable reason but never over a better state", () => {
    const result = buildGithubScan(
      input({
        members: [orgMember(1, "joined")],
        invitations: [invitation(2, "waiting")],
        failedInvitations: [
          {
            id: 3,
            inviteeLogin: "expired",
            email: null,
            failedAt: created,
            failedReason: "Invite expired",
          },
          {
            id: 4,
            inviteeLogin: "joined",
            email: null,
            failedAt: created,
            failedReason: "Invite expired",
          },
          {
            id: 5,
            inviteeLogin: "waiting",
            email: null,
            failedAt: created,
            failedReason: "Invite expired",
          },
        ],
        resolvedLogins: new Map([
          ["waiting", { id: 20, login: "waiting", avatarUrl: "" }],
          ["expired", { id: 21, login: "expired", avatarUrl: "" }],
        ]),
      }),
    );

    const states = Object.fromEntries(
      result.memberships.map((m) => [m.accountExternalId, m]),
    );
    expect(states["1"].state).toBe("member");
    expect(states["20"].state).toBe("invited");
    expect(states["21"]).toMatchObject({
      state: "invite_failed",
      detail: "Zaproszenie wygasło.",
      externalRef: "3",
    });
  });

  it("ignores failed invitations older than 30 days", () => {
    const now = new Date("2026-07-01T00:00:00Z");
    const failed = (id: number, login: string, failedAt: Date) => ({
      id,
      inviteeLogin: login,
      email: null,
      failedAt,
      failedReason: "Invite expired",
    });
    const result = buildGithubScan(
      input({
        now,
        failedInvitations: [
          failed(1, "old", new Date("2026-05-01T00:00:00Z")),
          failed(2, "recent", new Date("2026-06-20T00:00:00Z")),
        ],
        resolvedLogins: new Map([
          ["old", { id: 1, login: "old", avatarUrl: "" }],
          ["recent", { id: 2, login: "recent", avatarUrl: "" }],
        ]),
      }),
    );

    expect(result.memberships.map((m) => m.accountExternalId)).toEqual(["2"]);
  });

  it("describes failure reasons in Polish", () => {
    expect(describeFailedInvitation(null)).toBe(
      "Zaproszenie nie powiodło się.",
    );
    expect(
      describeFailedInvitation("Two factor authentication required"),
    ).toContain("2FA");
    expect(describeFailedInvitation("Something odd")).toContain(
      "Something odd",
    );
  });

  it("keeps outside collaborators as accounts without memberships", () => {
    const result = buildGithubScan(
      input({
        outsideCollaborators: [{ id: 8, login: "visitor", avatarUrl: "" }],
      }),
    );

    expect(account(result, "8")?.metadata).toEqual({
      outsideCollaborator: true,
    });
    expect(result.memberships).toEqual([]);
  });

  it("publishes direct team members only, with level and parent", () => {
    const result = buildGithubScan(
      input({
        members: [orgMember(1, "parent-only"), orgMember(2, "child-only")],
        teams: [team(100, "Parent"), team(101, "Child", 100)],
        teamMembers: new Map([
          [100, [{ userId: 1, login: "parent-only", role: "member" as const }]],
          [
            101,
            [{ userId: 2, login: "child-only", role: "maintainer" as const }],
          ],
        ]),
      }),
    );

    expect(
      result.memberships
        .filter((m) => m.targetKind === "github_team")
        .map((m) => [m.targetId, m.accountExternalId, m.level]),
    ).toEqual([
      ["100", "1", "member"],
      ["101", "2", "maintainer"],
    ]);
    expect(
      result.targets.map((t) => [t.kind, t.externalId, t.parentExternalId]),
    ).toEqual([
      ["github_org", "Solvro", null],
      ["github_team", "100", null],
      ["github_team", "101", "100"],
    ]);
    expect(result.targets[2].metadata).toEqual({
      slug: "child",
      nodeId: "node-101",
      privacy: "closed",
    });
  });

  it("does not publish a team whose members couldn't be read", () => {
    const result = buildGithubScan(
      input({
        teams: [team(100, "Gone"), team(101, "Empty")],
        teamMembers: new Map([
          [100, null],
          [101, []],
        ]),
      }),
    );

    expect(result.targets.map((t) => t.externalId)).toEqual(["Solvro", "101"]);
    expect(result.stats.unreadableTeams).toBe(1);
    expect(result.scannedTargetKinds).toEqual(["github_org", "github_team"]);
  });

  it("makes teams read-only without the Members write permission", () => {
    const result = buildGithubScan(
      input({
        canManageTeams: false,
        teams: [team(100, "Team")],
        teamMembers: new Map([[100, []]]),
      }),
    );

    expect(
      result.targets.find((t) => t.kind === "github_team")?.manageable,
    ).toBe(false);
  });

  it("includes accounts for stored member logins that exist", () => {
    const result = buildGithubScan(
      input({
        memberLogins: ["Fresh", "ghost"],
        resolvedLogins: new Map([
          ["fresh", { id: 50, login: "fresh", avatarUrl: "" }],
          ["ghost", null],
        ]),
      }),
    );

    expect(result.accounts.map((a) => a.externalId)).toEqual(["50"]);
    expect(result.memberships).toEqual([]);
  });
});
