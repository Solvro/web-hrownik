import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  commitContributorLink,
  ignoreGithubContributor,
  lookupGithubAccountForLink,
  previewContributorLink,
} from "@/actions/github";
import { createMember, previewCreateMember } from "@/actions/members";
import { db } from "@/db";
import {
  accessEvent,
  accessTarget,
  externalAccount,
  externalMembership,
} from "@/db/schema/access";
import { githubActivityEvent, projectRepository } from "@/db/schema/github";
import { member } from "@/db/schema/members";
import { project } from "@/db/schema/projects";
import { getDiscrepancies } from "@/lib/access/discrepancies";
import { githubAccessProvider } from "@/lib/access/providers/github";
import { linkResolvedGithubAccount } from "@/lib/access/providers/github-identity";
import { loadGithubMemberWarnings } from "@/lib/access/providers/github-warnings";
import {
  getAccessProvider,
  registerAccessProvider,
} from "@/lib/access/providers/registry";
import { runAccessScan } from "@/lib/access/scan";
import type { TargetRef } from "@/lib/access/types";
import * as githubOrg from "@/lib/integrations/github-org";
import { GithubRateLimitError } from "@/lib/integrations/github-rate-limit";

import { ORG, githubTeam } from "../fixtures/access";
import type { FakeOrgWorld } from "../fixtures/fake-github-org";
import {
  addMember,
  addTeam,
  addUser,
  createWorld,
  installFakeGithubOrg,
  invite,
  putInTeam,
} from "../fixtures/fake-github-org";
import { insertRule, membershipsOf, resetAccessTables } from "./access-helpers";
import { accountOf, holdingsOf, scanGithub, sorted } from "./github-helpers";
import {
  createMemberWithoutGrants,
  getAdminMemberId,
  resetMembersAndSections,
} from "./helpers";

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
  isGithubConfigured: () => true,
  getGithubOrgName: () => "Solvro",
}));

let actingMemberId: string | null = null;

vi.mock("@/lib/current-member", () => ({
  getCurrentMember: async () => ({
    id: actingMemberId ?? (await getAdminMemberId()),
  }),
}));

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

const ORG_TARGET: TargetRef = ORG;

async function memberWithLogin(
  fullName: string,
  githubUsername: string | null,
) {
  const [created] = await db
    .insert(member)
    .values({ fullName, status: "active", githubUsername })
    .returning();
  return created.id;
}

async function insertActivity(login: string): Promise<string> {
  const [projectRow] = await db
    .insert(project)
    .values({ name: "Activity", slug: `activity-${String(Date.now())}` })
    .returning();
  const [repo] = await db
    .insert(projectRepository)
    .values({
      projectId: projectRow.id,
      githubRepoFullName: `Solvro/${projectRow.slug}`,
      githubRepoId: String(Date.now()),
    })
    .returning();
  const [event] = await db
    .insert(githubActivityEvent)
    .values({
      projectRepositoryId: repo.id,
      projectId: projectRow.id,
      memberId: null,
      githubLogin: login,
      type: "commit",
      externalId: "abc",
      occurredAt: new Date(),
      url: "https://github.com/Solvro/x/commit/abc",
    })
    .returning();
  return event.id;
}

function form() {
  return {
    fullName: "Nowa Osoba",
    status: "new" as const,
    emails: [{ email: "nowa@example.com", kind: "login" as const }],
    roleAssignments: [],
    githubUsername: "Newbie",
    sendDiscordInvite: false,
  };
}

const repoRow = async (externalId: string) => {
  const account = await accountOf(externalId);
  await db.insert(externalMembership).values({
    externalAccountId: account.id,
    provider: "github",
    targetKind: "github_repo",
    targetId: "900",
    state: "collaborator",
    accessLevel: "push",
    seenVia: "scan",
    seenAt: new Date(),
  });
};

describe("provider scan and identity on GitHub", () => {
  let world: FakeOrgWorld;

  beforeEach(async () => {
    await resetMembersAndSections();
    await resetAccessTables();
    actingMemberId = null;
    world = createWorld();
    installFakeGithubOrg(world, vi.mocked(githubOrg));
    registerAccessProvider(githubAccessProvider);
  });

  it("is registered for server-side entry points", () => {
    expect(getAccessProvider("github")).toBe(githubAccessProvider);
  });

  it("stores scanned public names for bulk suggestions without linking by name", async () => {
    addMember(world, 10, "janK", "member", { name: "Jan Kowalski" });
    addUser(world, 11, "visitor", { name: "Anna Nowak" });
    world.outsideCollaborators.add(11);
    await memberWithLogin("Jan Kowalski", null);
    const outcome = await scanGithub();
    expect(outcome.status).toBe("succeeded");
    expect(await accountOf("10")).toMatchObject({
      displayName: "Jan Kowalski",
      memberId: null,
    });
    expect(await accountOf("11")).toMatchObject({
      displayName: "Anna Nowak",
      memberId: null,
    });
    expect(githubOrg.getGithubUserNames).toHaveBeenCalled();
    expect(world.writes).toEqual([]);
  });

  describe("identity", () => {
    it("links a stored login to its numeric id without touching GitHub", async () => {
      addMember(world, 10, "janK");
      const memberId = await memberWithLogin("Jan Kowalski", "JANk ");

      const outcome = await scanGithub();

      expect(outcome.status).toBe("succeeded");
      const account = await accountOf("10");
      expect(account).toMatchObject({
        memberId,
        disposition: "linked",
        linkSource: "matched",
        handle: "janK",
      });
      expect(world.writes).toEqual([]);
    });

    it("resolves the login of a member who is not in the organization yet", async () => {
      addUser(world, 11, "newbie");
      const memberId = await memberWithLogin("Nowy Członek", "newbie");

      await scanGithub();

      const account = await accountOf("11");
      expect(account.memberId).toBe(memberId);
      expect(await membershipsOf(account.id)).toEqual([]);
    });

    it("reports a login that does not exist as a missing identity", async () => {
      const memberId = await memberWithLogin("Duch", "no-such-user");
      await insertRule(ORG_TARGET, {
        subjectType: "member_status",
        statuses: ["active"],
      });

      await scanGithub();

      const discrepancies = await getDiscrepancies({ provider: "github" });
      expect(
        discrepancies
          .filter(({ memberId: id }) => id === memberId)
          .map(({ kind }) => kind),
      ).toEqual(["missing_identity"]);
      expect(await db.query.externalAccount.findMany()).toEqual([]);
    });

    it("leaves a login shared by two members to the board", async () => {
      addMember(world, 12, "dup");
      const first = await memberWithLogin("Pierwszy", "dup");
      const second = await memberWithLogin("Drugi", "DUP");

      await scanGithub();

      const account = await accountOf("12");
      expect(account).toMatchObject({
        memberId: null,
        disposition: "unmatched",
      });
      const discrepancies = await getDiscrepancies({ provider: "github" });
      const unknown = discrepancies.find(
        ({ kind }) => kind === "unknown_account",
      );
      expect(
        sorted(unknown?.candidates.map(({ memberId }) => memberId) ?? []),
      ).toEqual(sorted([first, second]));
      const collisions = discrepancies.filter(
        ({ details }) => details?.reason === "login_collision",
      );
      expect(
        sorted(collisions.flatMap(({ memberId }) => memberId ?? [])),
      ).toEqual(sorted([first, second]));
      expect(collisions[0].details).toMatchObject({ login: "dup" });
    });

    it("follows a login change by id, audits it and automatically updates the profile", async () => {
      addMember(world, 10, "old-login");
      const memberId = await memberWithLogin("Jan Kowalski", "old-login");
      await scanGithub();
      const before = await accountOf("10");
      const [project1] = await db
        .insert(project)
        .values({ name: "Rename", slug: `rename-${String(Date.now())}` })
        .returning();
      const [repo] = await db
        .insert(projectRepository)
        .values({
          projectId: project1.id,
          githubRepoFullName: "Solvro/rename",
          githubRepoId: "42",
        })
        .returning();
      await db.insert(githubActivityEvent).values({
        projectRepositoryId: repo.id,
        projectId: project1.id,
        memberId: null,
        githubLogin: "new-login",
        type: "commit",
        externalId: "abc",
        occurredAt: new Date(),
        url: "https://github.com/Solvro/rename/commit/abc",
      });

      world.users.set(10, {
        id: 10,
        login: "new-login",
        type: "User",
        name: null,
      });
      await scanGithub();

      const after = await accountOf("10");
      expect(after).toMatchObject({
        id: before.id,
        memberId,
        handle: "new-login",
      });
      const events = await db.query.accessEvent.findMany({
        where: eq(accessEvent.action, "login_rename"),
      });
      expect(events).toHaveLength(1);
      expect(events[0].detail).toContain("z old-login na new-login");
      expect(world.writes).toEqual([]);

      const updated = await db.query.member.findFirst({
        where: eq(member.id, memberId),
      });
      expect(updated?.githubUsername).toBe("new-login");
      const activity = await db.query.githubActivityEvent.findFirst();
      expect(activity?.memberId).toBe(memberId);
    });

    it("keeps identity when a renamed linked account conflicts with a typed hint", async () => {
      addMember(world, 10, "old-login");
      const owner = await memberWithLogin("Właściciel", "old-login");
      await scanGithub();
      const hintOwner = await memberWithLogin("Tylko wskazówka", "NEW-LOGIN");
      world.users.set(10, {
        id: 10,
        login: "new-login",
        type: "User",
        name: null,
      });
      const eventId = await insertActivity("new-login");
      await scanGithub();
      const linked = await accountOf("10");
      expect(linked.memberId).toBe(owner);
      const profile1 = await db.query.member.findFirst({
        where: eq(member.id, owner),
      });
      expect(profile1?.githubUsername).toBe("new-login");
      const activity = await db.query.githubActivityEvent.findFirst({
        where: eq(githubActivityEvent.id, eventId),
      });
      expect(activity?.memberId).toBe(owner);
      const profile2 = await db.query.member.findFirst({
        where: eq(member.id, hintOwner),
      });
      expect(profile2?.githubUsername).toBe("NEW-LOGIN");
    });

    it("refreshes a linked account outside the org by ID after its old login is reused", async () => {
      addUser(world, 10, "old-login");
      const owner = await memberWithLogin("Właściciel", "old-login");
      await scanGithub();
      const before = await accountOf("10");
      world.users.set(10, {
        id: 10,
        login: "new-login",
        type: "User",
        name: null,
      });
      addUser(world, 11, "old-login");
      await scanGithub();
      expect(await accountOf("10")).toMatchObject({
        id: before.id,
        memberId: owner,
        handle: "new-login",
      });
      const profile3 = await db.query.member.findFirst({
        where: eq(member.id, owner),
      });
      expect(profile3?.githubUsername).toBe("new-login");
      expect(vi.mocked(githubOrg.getGithubUserById)).toHaveBeenCalledWith(10);
      expect(world.writes).toEqual([]);
    });

    it("refreshes stale inventory data when resolving an unlinked account", async () => {
      const owner = await memberWithLogin("Właściciel", "new-login");
      await db
        .insert(externalAccount)
        .values({ provider: "github", externalId: "10", handle: "old-login" });
      await db.transaction(async (tx) =>
        linkResolvedGithubAccount(tx, owner, {
          externalId: "10",
          handle: "new-login",
          avatarUrl: "avatar",
        }),
      );
      expect(await accountOf("10")).toMatchObject({
        memberId: owner,
        handle: "new-login",
        avatarUrl: "avatar",
      });
      const profile4 = await db.query.member.findFirst({
        where: eq(member.id, owner),
      });
      expect(profile4?.githubUsername).toBe("new-login");
    });

    it("looks a typed login up for confirmation", async () => {
      addUser(world, 20, "someone", { name: "Ktoś" });

      const lookup = await lookupGithubAccountForLink("SomeOne");

      expect(lookup).toMatchObject({
        newAccount: {
          provider: "github",
          externalId: "20",
          handle: "someone",
          displayName: "Ktoś",
        },
        linkedMember: null,
      });
      expect(await lookupGithubAccountForLink("nobody")).toBeNull();
    });

    it("ignores a contributor, with an audit entry, for the board only", async () => {
      addUser(world, 30, "Outsider");

      actingMemberId = await createMemberWithoutGrants();
      await expect(
        ignoreGithubContributor("outsider", { reason: "gość" }),
      ).rejects.toThrow("Tylko zarząd");
      actingMemberId = null;

      await ignoreGithubContributor("outsider", {
        reason: "zewnętrzny kontrybutor",
      });

      expect(await accountOf("30")).toMatchObject({
        disposition: "ignored",
        ignoreReason: "zewnętrzny kontrybutor",
        handle: "Outsider",
      });
      const events = await db.query.accessEvent.findMany({
        where: eq(accessEvent.action, "ignore"),
      });
      expect(events).toHaveLength(1);
    });

    it("links a contributor: login, account and past activity", async () => {
      addUser(world, 31, "Contributor");
      const memberId = await memberWithLogin("Jan Kowalski", null);
      const activity = await insertActivity("contributor");

      const preview = await previewContributorLink("contributor", memberId);
      expect(preview.providers.map(({ key }) => key)).toContain("github");
      await commitContributorLink("contributor", memberId, {});

      const updated = await db.query.member.findFirst({
        where: eq(member.id, memberId),
      });
      expect(updated?.githubUsername).toBe("Contributor");
      expect(await accountOf("31")).toMatchObject({
        memberId,
        disposition: "linked",
        linkSource: "manual",
      });
      const event = await db.query.githubActivityEvent.findFirst({
        where: eq(githubActivityEvent.id, activity),
      });
      expect(event?.memberId).toBe(memberId);

      actingMemberId = await createMemberWithoutGrants();
      await expect(
        previewContributorLink("contributor", memberId),
      ).rejects.toThrow("Tylko zarząd");
    });

    it("links a resolved account once and never steals a linked one", async () => {
      const resolved = {
        externalId: "41",
        handle: "Racer",
        avatarUrl: "https://example.test/a.png",
      };
      const first = await memberWithLogin("Jan Kowalski", "racer");
      const second = await memberWithLogin("Anna Nowak", null);

      await linkResolvedGithubAccount(db, first, resolved);
      await linkResolvedGithubAccount(db, second, resolved);

      expect(await accountOf("41")).toMatchObject({
        memberId: first,
        linkSource: "matched",
      });
    });

    it("refuses a login that another member's profile holds", async () => {
      addUser(world, 32, "Taken");
      await memberWithLogin("Anna Nowak", "taken");
      const memberId = await memberWithLogin("Jan Kowalski", null);

      await expect(previewContributorLink("Taken", memberId)).rejects.toThrow(
        "już zapisany u innego członka",
      );
      await expect(
        ignoreGithubContributor("Taken", { reason: "zewnętrzny kontrybutor" }),
      ).rejects.toThrow("zapisany w profilu członka");
      await expect(accountOf("32")).rejects.toThrow("No account");
    });
  });

  describe("member warnings", () => {
    it("reports login mismatch, missing membership and invitation problems", async () => {
      addMember(world, 1, "present");
      addUser(world, 2, "waiting");
      invite(world, 2);
      addUser(world, 3, "failed");
      world.failedInvitations.push({
        id: 9,
        userId: 3,
        reason: "Invite expired",
      });
      addUser(world, 4, "absent");
      addMember(world, 5, "renamed-now");
      const present = await memberWithLogin("Obecny", "present");
      const waiting = await memberWithLogin("Czeka", "waiting");
      const failed = await memberWithLogin("Nieudane", "failed");
      const absent = await memberWithLogin("Nieobecny", "absent");
      const renamed = await memberWithLogin("Zmieniony", "renamed-now");
      await scanGithub();
      await db
        .update(member)
        .set({ githubUsername: "old-name" })
        .where(eq(member.id, renamed));

      const warnings = await loadGithubMemberWarnings();

      expect(warnings[present]).toBeUndefined();
      expect(warnings[waiting]).toEqual([
        "Zaproszenie do organizacji czeka na akceptację",
      ]);
      expect(warnings[failed][0]).toContain("nie powiodło się");
      expect(warnings[absent]).toEqual(["Nie ma go w organizacji GitHub"]);
      expect(warnings[renamed][0]).toContain("@renamed-now");
    });

    it("names the teams where access differs", async () => {
      addMember(world, 1, "present");
      addTeam(world, 7, "Backend");
      const memberId = await memberWithLogin("Obecny", "present");
      await insertRule(
        { provider: "github", kind: "github_team", id: "7" },
        { subjectType: "member_status", statuses: ["active"], level: "member" },
      );
      await scanGithub();

      const expected = ["Zespoły GitHub różnią się od HRownika: Backend"];
      const everyone = await loadGithubMemberWarnings();
      const one = await loadGithubMemberWarnings(memberId);
      expect([everyone[memberId], one[memberId]]).toEqual([expected, expected]);
      expect(
        await loadGithubMemberWarnings(memberId, { teams: false }),
      ).toEqual({});
    });
  });

  describe("member creation", () => {
    it("plans the organization invite in the diff and never invites directly", async () => {
      addUser(world, 11, "newbie");
      await insertRule(ORG_TARGET, {
        subjectType: "member_status",
        statuses: ["new", "active"],
      });

      const preview = await previewCreateMember(form());
      const github = preview.providers.find(({ key }) => key === "github");
      expect(github?.operations.map(({ kind }) => kind)).toEqual(["invite"]);
      expect(world.writes).toEqual([]);

      const { id, executions } = await createMember(form(), {
        github: { apply: true, fingerprint: github?.fingerprint ?? "" },
      });

      expect(executions[0].operations.map(({ status }) => status)).toEqual([
        "succeeded",
      ]);
      expect(world.invitations.map(({ userId }) => userId)).toEqual([11]);
      expect(await accountOf("11")).toMatchObject({
        memberId: id,
        linkSource: "matched",
      });
    });

    it("retries a flaky lookup once and notes a failed one in the preview", async () => {
      addUser(world, 11, "newbie");
      const lookup = vi.mocked(githubOrg.getGithubUserByLogin);
      lookup.mockClear();
      lookup.mockRejectedValueOnce(new Error("socket hang up"));
      const flaky = await previewCreateMember(form());
      expect(flaky.notes).toBeUndefined();
      expect(lookup).toHaveBeenCalledTimes(2);

      const unavailable = Object.assign(new Error("bad"), { status: 502 });
      lookup.mockRejectedValueOnce(unavailable);
      lookup.mockRejectedValueOnce(unavailable);
      const preview = await previewCreateMember(form());
      expect(preview.notes?.[0]).toContain(
        "Nie udało się sprawdzić konta GitHub",
      );
    });

    it("saves the member without an invite when the box is unchecked", async () => {
      addUser(world, 11, "newbie");
      await insertRule(ORG_TARGET, {
        subjectType: "member_status",
        statuses: ["new"],
      });

      await createMember(form(), {});

      expect(world.writes).toEqual([]);
    });
  });

  describe("inventory", () => {
    it("records owners, bots, invitations and failed invitations", async () => {
      addMember(world, 1, "owner", "admin");
      addMember(world, 2, "ci-bot", "member", { type: "Bot" });
      addMember(world, 3, "regular");
      addUser(world, 4, "invited");
      const invitation = invite(world, 4, new Date("2026-05-30T10:00:00Z"));
      addUser(world, 5, "no-2fa");
      world.failedInvitations.push({
        id: 77,
        userId: 5,
        reason: "Two factor authentication required",
      });
      world.invitations.push({
        id: 78,
        userId: null,
        email: "Guest@Example.com",
        createdAt: new Date("2026-05-30T10:00:00Z"),
      });

      await scanGithub();

      expect(await accountOf("1")).toMatchObject({ isOwner: true });
      expect(await accountOf("2")).toMatchObject({ isBot: true });
      const invited = await accountOf("4");
      const [invitedRow] = await db.query.externalMembership.findMany({
        where: eq(externalMembership.externalAccountId, invited.id),
      });
      expect(invitedRow).toMatchObject({
        state: "invited",
        externalRef: String(invitation.id),
        expiresAt: new Date("2026-06-06T10:00:00Z"),
      });
      const failed = await accountOf("5");
      const [failedRow] = await db.query.externalMembership.findMany({
        where: eq(externalMembership.externalAccountId, failed.id),
      });
      expect(failedRow).toMatchObject({ state: "invite_failed" });
      expect(failedRow.detail).toContain("2FA");
      const emailAccount = await accountOf("email:guest@example.com");
      expect(emailAccount.displayName).toBe("Guest@Example.com");

      const discrepancies = await getDiscrepancies({ provider: "github" });
      const unknown = discrepancies.filter(
        ({ kind }) => kind === "unknown_account",
      );
      // Owners and bots are protected; failed invitations hold nothing.
      expect(
        sorted(unknown.map(({ account }) => account?.externalId ?? "")),
      ).toEqual(["3", "4", "email:guest@example.com"]);
      const emailDiscrepancy = unknown.find(
        ({ account }) => account?.externalId === "email:guest@example.com",
      );
      expect(emailDiscrepancy?.operations.map(({ kind }) => kind)).toEqual([
        "cancel_invite",
      ]);
    });

    it("keeps outside collaborators as accounts without memberships", async () => {
      addUser(world, 6, "outside");
      world.outsideCollaborators.add(6);

      await scanGithub();

      const account = await accountOf("6");
      expect(await membershipsOf(account.id)).toEqual([]);
      const discrepancies = await getDiscrepancies({ provider: "github" });
      expect(
        discrepancies.filter(({ kind }) => kind === "unknown_account"),
      ).toEqual([]);
    });

    it("stores only direct team members, with the parent relation", async () => {
      addMember(world, 1, "parent-member");
      addMember(world, 2, "child-member");
      addMember(world, 3, "child-lead");
      addTeam(world, 100, "Parent");
      addTeam(world, 101, "Child", 100);
      putInTeam(world, 100, 1);
      putInTeam(world, 101, 2);
      putInTeam(world, 101, 3, "maintainer");

      await scanGithub();

      const levelsOf = async (teamId: string) => {
        const rows = await db.query.externalMembership.findMany({
          where: eq(externalMembership.targetId, teamId),
        });
        return sorted(rows.map(({ accessLevel }) => accessLevel ?? ""));
      };
      expect(await levelsOf(githubTeam("100").id)).toEqual(["member"]);
      expect(await levelsOf(githubTeam("101").id)).toEqual([
        "maintainer",
        "member",
      ]);
      const childTarget = await db.query.accessTarget.findFirst({
        where: eq(accessTarget.externalId, "101"),
      });
      expect(childTarget).toMatchObject({
        label: "Child",
        parentExternalId: "100",
        manageable: true,
        metadata: { slug: "child", nodeId: "node-101" },
      });
    });

    it("treats a deleted team as missing, not empty", async () => {
      addMember(world, 1, "jan");
      addTeam(world, 100, "KN Solvro");
      putInTeam(world, 100, 1);
      const memberId = await memberWithLogin("Jan", "jan");
      await insertRule(githubTeam("100"), {
        subjectType: "member_status",
        statuses: ["active"],
        level: "member",
      });
      await scanGithub();

      world.teams = [];
      world.teamMembers.delete(100);
      await scanGithub();

      const target = await db.query.accessTarget.findFirst({
        where: eq(accessTarget.externalId, "100"),
      });
      expect(target?.deletedAt).not.toBeNull();
      const held = await holdingsOf("1");
      expect(held.filter((key) => key.startsWith("github_team"))).toEqual([]);
      const discrepancies = await getDiscrepancies({
        provider: "github",
        memberId,
      });
      expect(discrepancies).toEqual([
        expect.objectContaining({
          kind: "missing_access",
          operations: [
            expect.objectContaining({ precondition: "target_missing" }),
          ],
        }),
      ]);
    });

    it("makes teams read-only when the app may not write members", async () => {
      world.installation.permissions.members = "read";
      addTeam(world, 100, "Team");

      await scanGithub();

      const target = await db.query.accessTarget.findFirst({
        where: eq(accessTarget.externalId, "100"),
      });
      expect(target?.manageable).toBe(false);
    });

    it("keeps the previous snapshot when a scan fails halfway", async () => {
      addMember(world, 1, "jan");
      await scanGithub();
      const before = await db.query.externalMembership.findMany();

      world.readError = new Error("GitHub unavailable");
      const outcome = await scanGithub();

      expect(outcome).toMatchObject({
        status: "failed",
        error: "GitHub unavailable",
      });
      expect(await db.query.externalMembership.findMany()).toEqual(before);
    });

    it("refreshes single accounts with their team memberships", async () => {
      addMember(world, 1, "jan");
      addMember(world, 2, "ola");
      addTeam(world, 100, "KN Solvro");
      putInTeam(world, 100, 2);
      await insertRule(githubTeam("100"), {
        subjectType: "member_status",
        statuses: ["active"],
      });
      await scanGithub();
      putInTeam(world, 100, 1, "maintainer");
      world.members.delete(2);

      const outcome = await runAccessScan(githubAccessProvider, {
        accountExternalIds: ["1", "2"],
      });

      expect(outcome.status).toBe("succeeded");
      expect(await holdingsOf("1")).toEqual([
        "github_org:Solvro:member",
        "github_team:100:member",
      ]);
      expect(await holdingsOf("2")).toEqual([]);
    });
  });

  describe("review fixes", () => {
    it("keeps what a single-account refresh does not read", async () => {
      addUser(world, 6, "outside");
      world.outsideCollaborators.add(6);
      await scanGithub();
      await repoRow("6");

      await runAccessScan(githubAccessProvider, { accountExternalIds: ["6"] });

      const account = await accountOf("6");
      expect(account.metadata).toEqual({ outsideCollaborator: true });
      expect(await holdingsOf("6")).toEqual(["github_repo:900:collaborator"]);
    });

    it("forgets an outside collaborator a full scan no longer lists", async () => {
      addUser(world, 6, "outside");
      world.outsideCollaborators.add(6);
      await scanGithub();
      world.outsideCollaborators.delete(6);

      await scanGithub();
      await runAccessScan(githubAccessProvider, { accountExternalIds: ["6"] });

      const account = await accountOf("6");
      expect(account.metadata).not.toHaveProperty("outsideCollaborator");
    });

    it("survives a stored team that no longer exists on GitHub", async () => {
      addUser(world, 4, "waiting");
      invite(world, 4);
      await insertRule(githubTeam("200"), {
        subjectType: "member_status",
        statuses: ["active"],
        level: "member",
      });
      await db
        .update(accessTarget)
        .set({ metadata: { slug: "gone-team" } })
        .where(eq(accessTarget.externalId, "200"));

      const outcome = await scanGithub();
      const refreshed = await runAccessScan(githubAccessProvider, {
        accountExternalIds: ["4"],
      });

      expect(outcome.status).toBe("succeeded");
      expect(refreshed.status).toBe("succeeded");
      const target = await db.query.accessTarget.findFirst({
        where: eq(accessTarget.externalId, "200"),
      });
      expect(target?.deletedAt).not.toBeNull();
    });

    it("fails the scan when GraphQL can't resolve a listed team", async () => {
      addMember(world, 1, "jan");
      await scanGithub();
      const before = await db.query.externalMembership.findMany();
      addTeam(world, 100, "Flaky");
      world.teamMembers.delete(100);

      const outcome = await scanGithub();

      expect(outcome.status).toBe("failed");
      expect(outcome.error).toContain("Flaky");
      expect(await db.query.externalMembership.findMany()).toEqual(before);
    });

    it("keeps the snapshot when a rate limit hits mid scan", async () => {
      addMember(world, 1, "jan");
      await scanGithub();
      const before = await db.query.externalMembership.findMany();

      world.readError = new GithubRateLimitError(60_000);
      const outcome = await scanGithub();

      expect(outcome.status).toBe("failed");
      expect(await db.query.externalMembership.findMany()).toEqual(before);
    });

    it("keeps the bot flag when refreshing a single account", async () => {
      addMember(world, 2, "ci", "member", { type: "Bot" });

      await runAccessScan(githubAccessProvider, { accountExternalIds: ["2"] });

      expect(await accountOf("2")).toMatchObject({ isBot: true });
    });

    it("rejects non-board callers and invalid ids", async () => {
      actingMemberId = await createMemberWithoutGrants();
      const message = "Tylko zarząd może zarządzać integracjami.";

      await expect(lookupGithubAccountForLink("someone")).rejects.toThrow(
        message,
      );

      actingMemberId = null;
    });
  });

  describe("health", () => {
    it("warns about selected repositories and names missing permissions", async () => {
      world.installation.repositorySelection = "selected";
      world.installation.permissions = { members: "read", metadata: "read" };
      world.installation.events = ["organization"];

      const health = await githubAccessProvider.getHealth();

      expect(health.status).toBe("degraded");
      expect(health.warnings.join(" ")).toContain("wybranych repozytoriów");
      const byKey = Object.fromEntries(
        health.checks.map((check) => [check.key, check]),
      );
      expect(byKey.scan.ok).toBe(true);
      expect(byKey.members_write.detail).toContain("Members (zapis)");
      expect(byKey.activity.detail).toContain("Contents (odczyt)");
    });
  });

  describe("default rules", () => {
    it("offers the organization rule and the KN Solvro team once it is known", async () => {
      expect(await githubAccessProvider.defaultRules()).toHaveLength(1);
      addTeam(world, 100, "KN Solvro");

      await scanGithub();

      const rules = await githubAccessProvider.defaultRules();
      expect(
        rules.map(({ target, statuses }) => [target.kind, target.id, statuses]),
      ).toEqual([
        ["github_org", "Solvro", ["new", "active", "honorary"]],
        ["github_team", "100", ["active"]],
      ]);
    });
  });
});
