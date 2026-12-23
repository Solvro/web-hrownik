import { and, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { db } from "@/db";
import {
  accessTarget,
  externalAccount,
  externalMembership,
} from "@/db/schema/access";
import { githubTeamRepoPermission } from "@/db/schema/github";
import { invalidateGithubClient } from "@/lib/integrations/github";
import * as githubOrg from "@/lib/integrations/github-org";
import { handleGithubWebhook } from "@/lib/integrations/github-webhooks";

import {
  createTestMember,
  insertRule,
  resetAccessTables,
} from "./access-helpers";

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

vi.mock("@/lib/integrations/github", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/integrations/github")>()),
  getGithubOrgName: () => "Solvro",
  invalidateGithubClient: vi.fn(),
}));

const client = vi.mocked(githubOrg);

function user(id: number, login: string, type = "User") {
  return { id, login, avatar_url: `https://avatars.example/${login}`, type };
}

const organization = { login: "Solvro" };
const team = {
  id: 7,
  node_id: "node-7",
  name: "Backend",
  slug: "backend",
  privacy: "closed",
};

async function repoPermissions() {
  const rows = await db.select().from(githubTeamRepoPermission);
  return rows.map((row) => `${row.teamId}|${row.repoId}|${row.permission}`);
}

async function sendTeamRepo(action: string, repository: object) {
  await handleGithubWebhook("team", {
    action,
    organization,
    team,
    repository,
  });
}

async function accountOf(externalId: string) {
  return db.query.externalAccount.findFirst({
    where: eq(externalAccount.externalId, externalId),
  });
}

async function holdings(externalId: string) {
  const account = await accountOf(externalId);
  const rows = await db.query.externalMembership.findMany({
    where: eq(externalMembership.externalAccountId, account?.id ?? ""),
  });
  return rows
    .map(
      (row) => `${row.targetKind}:${row.targetId}:${row.state}:${row.seenVia}`,
    )
    .toSorted();
}

describe("gitHub webhooks update the snapshot", () => {
  beforeEach(async () => {
    await resetAccessTables();
    await db.delete(githubTeamRepoPermission);
    vi.clearAllMocks();
  });

  it("follows an invitation through acceptance and removal", async () => {
    await handleGithubWebhook("organization", {
      action: "member_invited",
      organization,
      invitation: {
        id: 55,
        login: "jan",
        email: null,
        created_at: "2026-06-01T10:00:00Z",
      },
      user: user(10, "jan"),
    });
    expect(await holdings("10")).toEqual(["github_org:Solvro:invited:webhook"]);
    const invited = await db.query.externalMembership.findFirst();
    expect(invited).toMatchObject({ externalRef: "55" });
    expect(invited?.expiresAt).toEqual(new Date("2026-06-08T10:00:00Z"));

    await handleGithubWebhook("organization", {
      action: "member_added",
      organization,
      membership: { role: "member", state: "active", user: user(10, "jan") },
    });
    expect(await holdings("10")).toEqual(["github_org:Solvro:member:webhook"]);

    const joined = await accountOf("10");
    await db.insert(externalMembership).values({
      externalAccountId: joined?.id ?? "",
      provider: "github",
      targetKind: "github_team",
      targetId: "7",
      state: "member",
      seenVia: "scan",
    });
    await handleGithubWebhook("organization", {
      action: "member_removed",
      organization,
      membership: { role: "member", state: "active", user: user(10, "jan") },
    });
    expect(await holdings("10")).toEqual([]);
  });

  it("records owners from the membership role", async () => {
    await handleGithubWebhook("organization", {
      action: "member_added",
      organization,
      membership: { role: "admin", state: "active", user: user(1, "boss") },
    });

    expect(await accountOf("1")).toMatchObject({
      isOwner: true,
      handle: "boss",
    });
  });

  it("keys e-mail invitations by their address", async () => {
    await handleGithubWebhook("organization", {
      action: "member_invited",
      organization,
      invitation: {
        id: 56,
        login: null,
        email: "Guest@Example.com",
        created_at: "2026-06-01T10:00:00Z",
      },
      user: user(0, ""),
    });

    expect(await holdings("email:guest@example.com")).toEqual([
      "github_org:Solvro:invited:webhook",
    ]);
  });

  it("applies team membership with the live role and never demotes owners", async () => {
    await handleGithubWebhook("organization", {
      action: "member_added",
      organization,
      membership: { role: "admin", state: "active", user: user(1, "boss") },
    });
    client.getTeamMembership.mockResolvedValue({
      state: "active",
      role: "maintainer",
    });

    await handleGithubWebhook("membership", {
      action: "added",
      scope: "team",
      organization,
      member: user(1, "boss"),
      team,
    });

    expect(await holdings("1")).toEqual([
      "github_org:Solvro:member:webhook",
      "github_team:7:member:webhook",
    ]);
    const row = await db.query.externalMembership.findFirst({
      where: eq(externalMembership.targetKind, "github_team"),
    });
    expect(row?.accessLevel).toBe("maintainer");
    expect(await accountOf("1")).toMatchObject({ isOwner: true });

    await handleGithubWebhook("membership", {
      action: "removed",
      scope: "team",
      organization,
      member: user(1, "boss"),
      team,
    });
    expect(await holdings("1")).toEqual(["github_org:Solvro:member:webhook"]);
  });

  it("falls back to the member level when the role can't be read", async () => {
    client.getTeamMembership.mockRejectedValue(new Error("boom"));

    await handleGithubWebhook("membership", {
      action: "added",
      scope: "team",
      organization,
      member: user(2, "ola"),
      team,
    });

    const row = await db.query.externalMembership.findFirst();
    expect(row?.accessLevel).toBe("member");
  });

  it("keeps the team catalogue current and drops deleted teams", async () => {
    await handleGithubWebhook("team", {
      action: "created",
      organization,
      team: { ...team, parent: { id: 3 } },
    });
    const created = await db.query.accessTarget.findFirst({
      where: eq(accessTarget.externalId, "7"),
    });
    expect(created).toMatchObject({
      label: "Backend",
      parentExternalId: "3",
      manageable: true,
      metadata: { slug: "backend", nodeId: "node-7" },
    });

    await handleGithubWebhook("team", {
      action: "edited",
      organization,
      team: { ...team, name: "Backend 2", slug: "backend-2", parent: null },
      changes: { name: { from: "Backend" } },
    });
    const edited = await db.query.accessTarget.findFirst({
      where: eq(accessTarget.externalId, "7"),
    });
    expect(edited).toMatchObject({
      label: "Backend 2",
      parentExternalId: null,
      metadata: { slug: "backend-2" },
    });

    await handleGithubWebhook("membership", {
      action: "added",
      scope: "team",
      organization,
      member: user(2, "ola"),
      team,
    });
    await handleGithubWebhook("team", {
      action: "deleted",
      organization,
      team,
    });

    const deleted = await db.query.accessTarget.findFirst({
      where: and(
        eq(accessTarget.externalId, "7"),
        eq(accessTarget.kind, "github_team"),
      ),
    });
    expect(deleted?.deletedAt).not.toBeNull();
    expect(await holdings("2")).toEqual([]);
  });

  it("keeps the team's repository permission from the payload", async () => {
    await insertRule(
      { provider: "github", kind: "github_team", id: "7" },
      { subjectType: "member_status", statuses: ["active"], level: "member" },
    );
    await sendTeamRepo("added_to_repository", {
      id: 90,
      permissions: { pull: true, push: true, admin: false },
    });
    expect(await repoPermissions()).toEqual(["7|90|push"]);

    await sendTeamRepo("edited", {
      id: 90,
      permissions: { pull: true, push: true, maintain: true },
    });
    expect(await repoPermissions()).toEqual(["7|90|maintain"]);

    // Without permission flags there is nothing to record: the scan will.
    await sendTeamRepo("added_to_repository", { id: 91 });
    expect(await repoPermissions()).toEqual(["7|90|maintain"]);

    // Flags that grant nothing say nothing about the level.
    await sendTeamRepo("added_to_repository", {
      id: 92,
      permissions: { pull: false, push: false },
    });
    expect(await repoPermissions()).toEqual(["7|90|maintain"]);

    await sendTeamRepo("removed_from_repository", { id: 90 });
    expect(await repoPermissions()).toEqual([]);
  });

  it("stores permissions only for teams the scan reads", async () => {
    const added = { id: 90, permissions: { push: true } };
    await sendTeamRepo("added_to_repository", added);
    expect(await repoPermissions()).toEqual([]);

    // The parent of a managed team is read by the scan, for inheritance.
    await insertRule(
      { provider: "github", kind: "github_team", id: "8" },
      { subjectType: "member_status", statuses: ["active"], level: "member" },
    );
    await handleGithubWebhook("team", {
      action: "created",
      organization,
      team,
    });
    await db
      .update(accessTarget)
      .set({ parentExternalId: "7" })
      .where(eq(accessTarget.externalId, "8"));
    await sendTeamRepo("added_to_repository", added);
    expect(await repoPermissions()).toEqual(["7|90|push"]);
  });

  it("keeps the account link when its app authorization is revoked", async () => {
    const memberId = await createTestMember("Jan Kowalski", "active");
    await db.insert(externalAccount).values({
      provider: "github",
      externalId: "10",
      handle: "jan",
      memberId,
      disposition: "linked",
      linkSource: "oauth",
    });
    const before = await accountOf("10");

    await handleGithubWebhook("github_app_authorization", {
      action: "revoked",
      sender: user(10, "jan"),
    });

    expect(await accountOf("10")).toEqual(before);
  });

  it("learns accounts from collaborator events without storing access", async () => {
    await handleGithubWebhook("member", {
      action: "added",
      member: user(3, "guest"),
      repository: { owner: organization },
    });
    expect(await accountOf("3")).toMatchObject({ handle: "guest" });
    expect(await holdings("3")).toEqual([]);

    await handleGithubWebhook("member", {
      action: "removed",
      member: user(3, "guest"),
      repository: { owner: organization },
    });
    expect(await accountOf("3")).toBeDefined();
  });

  it("ignores events of other organizations", async () => {
    await handleGithubWebhook("organization", {
      action: "member_added",
      organization: { login: "Elsewhere" },
      membership: { role: "member", state: "active", user: user(4, "x") },
    });
    await handleGithubWebhook("team", {
      action: "created",
      organization: { login: "Elsewhere" },
      team,
    });

    expect(await accountOf("4")).toBeUndefined();
    expect(await db.query.accessTarget.findMany()).toEqual([]);
  });

  it("only warns when the organization is renamed", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {
      /* expected */
    });

    await handleGithubWebhook("organization", {
      action: "renamed",
      organization: { login: "Solvro-new" },
      changes: { login: { from: "Solvro" } },
    });

    expect(warn).toHaveBeenCalledWith(expect.stringContaining("GITHUB_ORG"));
    expect(await db.query.externalMembership.findMany()).toEqual([]);
    warn.mockRestore();
  });

  it("drops the cached client when the installation changes", async () => {
    await handleGithubWebhook("installation", {
      action: "new_permissions_accepted",
    });
    await handleGithubWebhook("installation_repositories", { action: "added" });

    expect(invalidateGithubClient).toHaveBeenCalledTimes(2);
  });

  it("never writes to GitHub", async () => {
    await handleGithubWebhook("organization", {
      action: "member_invited",
      organization,
      invitation: {
        id: 57,
        login: "jan",
        email: null,
        created_at: "2026-06-01T10:00:00Z",
      },
      user: user(10, "jan"),
    });

    for (const name of [
      "inviteToOrg",
      "removeOrgMember",
      "setTeamMembership",
      "removeTeamMembership",
      "cancelOrgInvitation",
    ] as const) {
      expect(client[name]).not.toHaveBeenCalled();
    }
  });
});
