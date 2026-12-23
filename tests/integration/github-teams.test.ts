import { RequestError } from "@octokit/request-error";
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Transaction } from "@/db";
import { db } from "@/db";
import { externalMembership } from "@/db/schema/access";
import {
  githubTeamRepoPermission,
  projectRepository,
  teamRepository,
} from "@/db/schema/github";
import { member } from "@/db/schema/members";
import { project, team, teamMember } from "@/db/schema/projects";
import { getDiscrepancies } from "@/lib/access/discrepancies";
import { hasRepoIssue } from "@/lib/access/github-repo-issues";
import { loadRepoAccess } from "@/lib/access/github-repo-view";
import {
  commitWithAccessChanges,
  previewAccessChanges,
} from "@/lib/access/operations";
import { githubAccessProvider } from "@/lib/access/providers/github";
import { collectRepoSnapshot } from "@/lib/access/providers/github-repos";
import { registerAccessProvider } from "@/lib/access/providers/registry";
import type { ExecutableOperation } from "@/lib/access/providers/types";
import type { PlannedOperation } from "@/lib/access/types";
import * as githubOrg from "@/lib/integrations/github-org";
import { handleGithubWebhook } from "@/lib/integrations/github-webhooks";
import { getMemberPermissions } from "@/lib/permissions";
import type { MemberPermissions } from "@/lib/permissions";

import { githubTeam } from "../fixtures/access";
import type { FakeOrgWorld } from "../fixtures/fake-github-org";
import {
  addMember,
  addTeam,
  addUser,
  createWorld,
  installFakeGithubOrg,
  putInTeam,
} from "../fixtures/fake-github-org";
import {
  createTestMember,
  insertRule,
  resetAccessTables,
} from "./access-helpers";
import { accountOf, scanGithub } from "./github-helpers";
import {
  createProjectLeader,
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

let world: FakeOrgWorld;

async function discrepancyKinds() {
  const all = await getDiscrepancies({ provider: "github" });
  return all.map(({ kind }) => kind);
}

function describeOps(operations: { kind: string; target: { id: string } }[]) {
  return operations
    .map(({ kind, target }) => `${kind} ${target.id}`)
    .toSorted((a, b) => a.localeCompare(b));
}

function executable(operation: PlannedOperation): ExecutableOperation {
  return { ...operation, id: "op", attempt: 1, actual: null };
}

async function createProject(slug: string) {
  const [row] = await db
    .insert(project)
    .values({ name: slug, slug: `${slug}-${String(Date.now())}` })
    .returning();
  return row;
}

async function createTeam(projectId: string, name: string) {
  const [row] = await db.insert(team).values({ projectId, name }).returning();
  return row;
}

async function join(
  teamId: string,
  memberId: string,
  executor: Transaction | typeof db = db,
) {
  const role = await db.query.roleDefinition.findFirst({
    where: (table, { eq: equals }) => equals(table.name, "programista"),
  });
  await executor
    .insert(teamMember)
    .values({ teamId, memberId, roleDefinitionId: role?.id ?? "" });
}

async function assignRepo(
  projectId: string,
  teamId: string,
  fullName: string,
  repoId: number,
  permission: "pull" | "triage" | "push" | "maintain" = "push",
) {
  const [repo] = await db
    .insert(projectRepository)
    .values({
      projectId,
      githubRepoFullName: fullName,
      githubRepoId: String(repoId),
    })
    .returning();
  await db
    .insert(teamRepository)
    .values({ teamId, projectRepositoryId: repo.id, permission });
  world.repoIds.set(fullName, repoId);
  return repo;
}

async function setupAssigned(permission: "pull" | "push" | "maintain") {
  addTeam(world, 7, "App Backend");
  const projectRow = await createProject("app");
  const teamRow = await createTeam(projectRow.id, "Backend");
  await insertRule(githubTeam("7"), {
    subjectType: "team",
    subjectId: teamRow.id,
    level: "member",
  });
  const repo = await assignRepo(
    projectRow.id,
    teamRow.id,
    "Solvro/app",
    42,
    permission,
  );
  world.teamRepos.set(7, new Map([["Solvro/app", permission]]));
  await scanGithub();
  const board = await getMemberPermissions(await getAdminMemberId());
  return { projectRow, teamRow, repo, board };
}

const unassignAll = async (tx: Transaction) => {
  await tx.delete(teamRepository);
};

describe("gitHub teams and repositories", () => {
  beforeEach(async () => {
    await resetMembersAndSections();
    await resetAccessTables();
    await db.delete(githubTeamRepoPermission);
    await db.delete(project);
    world = createWorld();
    installFakeGithubOrg(world, vi.mocked(githubOrg));
    registerAccessProvider(githubAccessProvider);
  });

  describe("repository permissions", () => {
    it("reports a missing or different team permission and fixes it without ever granting admin", async () => {
      addTeam(world, 7, "App Backend");
      const projectRow = await createProject("app");
      const teamRow = await createTeam(projectRow.id, "Backend");
      await insertRule(githubTeam("7"), {
        subjectType: "team",
        subjectId: teamRow.id,
        level: "member",
      });
      await assignRepo(projectRow.id, teamRow.id, "Solvro/app", 42, "push");
      world.teamRepos.set(7, new Map([["Solvro/app", "admin"]]));
      await scanGithub();

      const discrepancies = await getDiscrepancies({ provider: "github" });
      const mismatch = discrepancies.find(
        ({ kind }) => kind === "repo_permission_mismatch",
      );
      expect(mismatch?.details).toMatchObject({
        expected: "push",
        actual: "admin",
      });
      const [operation] = mismatch?.operations ?? [];
      expect(operation).toMatchObject({
        kind: "set_target_permission",
        level: "push",
        previousLevel: "admin",
        grantee: { kind: "github_team", id: "7" },
        target: { kind: "github_repo", id: "42" },
      });

      const result = await githubAccessProvider.execute(executable(operation), {
        triggeredByMemberId: null,
      });
      expect(result.status).toBe("succeeded");
      expect(world.teamRepos.get(7)?.get("Solvro/app")).toBe("push");

      const rejected = await githubAccessProvider.execute(
        executable({ ...operation, level: "admin" }),
        { triggeredByMemberId: null },
      );
      expect(rejected).toMatchObject({ status: "failed", retryable: false });
      expect(world.teamRepos.get(7)?.get("Solvro/app")).toBe("push");
      expect(
        await githubAccessProvider.isOperationStillNeeded?.(operation, {
          rules: [],
          targets: [],
          accounts: [],
          memberships: [],
          exceptions: [],
          now: new Date(),
        }),
      ).toBe(false);
    });

    it("reads and changes the repository by ID when its old name is reused", async () => {
      const { projectRow } = await setupAssigned("push");
      await db.update(githubTeamRepoPermission).set({ permission: "pull" });
      const discrepancies = await getDiscrepancies({ provider: "github" });
      const discrepancy = discrepancies.find(
        ({ kind }) => kind === "repo_permission_mismatch",
      );
      const [operation] = discrepancy?.operations ?? [];
      expect(operation).toBeDefined();

      // Repository 42 moved; another repository now owns its stored name.
      world.repoIds.set("Solvro/app", 99);
      world.repoIds.set("Solvro/renamed-app", 42);
      world.teamRepos.set(
        7,
        new Map([
          ["Solvro/app", "admin"],
          ["Solvro/renamed-app", "pull"],
        ]),
      );
      await db.insert(projectRepository).values({
        projectId: projectRow.id,
        githubRepoId: "99",
        githubRepoFullName: "Solvro/app",
      });
      addUser(world, 101, "original-collaborator");
      addUser(world, 102, "replacement-collaborator");
      world.repoCollaborators.set(
        "Solvro/renamed-app",
        new Map([[101, "push"]]),
      );
      world.repoCollaborators.set("Solvro/app", new Map([[102, "admin"]]));

      const snapshot = await collectRepoSnapshot([]);
      expect(
        snapshot?.memberships
          .filter(({ targetId }) => targetId === "42")
          .map(({ accountExternalId }) => accountExternalId),
      ).toEqual(["101"]);
      expect(
        snapshot?.memberships
          .filter(({ targetId }) => targetId === "99")
          .map(({ accountExternalId }) => accountExternalId),
      ).toEqual(["102"]);
      const result = await githubAccessProvider.execute(executable(operation), {
        triggeredByMemberId: null,
      });
      expect(result.status).toBe("succeeded");
      expect(world.teamRepos.get(7)?.get("Solvro/renamed-app")).toBe("push");
      expect(world.teamRepos.get(7)?.get("Solvro/app")).toBe("admin");
    });

    it("does not change permissions when the repository ID can no longer be resolved", async () => {
      await setupAssigned("push");
      await db.update(githubTeamRepoPermission).set({ permission: "pull" });
      const discrepancies = await getDiscrepancies({ provider: "github" });
      const discrepancy = discrepancies.find(
        ({ kind }) => kind === "repo_permission_mismatch",
      );
      const [operation] = discrepancy?.operations ?? [];
      expect(operation).toBeDefined();
      world.repoIds.set("Solvro/app", 99);
      const result = await githubAccessProvider.execute(executable(operation), {
        triggeredByMemberId: null,
      });
      expect(result.status).toBe("failed");
      expect(world.teamRepos.get(7)?.get("Solvro/app")).toBe("push");
      const snapshot = await collectRepoSnapshot([]);
      expect(snapshot?.memberships).toEqual([]);
    });

    it("accepts a permission inherited from the parent team", async () => {
      addTeam(world, 6, "App");
      addTeam(world, 7, "App Backend", 6);
      world.teamRepos.set(6, new Map([["Solvro/app", "maintain"]]));
      const projectRow = await createProject("app");
      const teamRow = await createTeam(projectRow.id, "Backend");
      await insertRule(githubTeam("7"), {
        subjectType: "team",
        subjectId: teamRow.id,
        level: "member",
      });
      await assignRepo(projectRow.id, teamRow.id, "Solvro/app", 42, "push");

      await scanGithub();

      const kinds = await discrepancyKinds();
      expect(kinds).not.toContain("repo_permission_mismatch");
    });

    it("stops expecting a permission once the repository is unassigned", async () => {
      addTeam(world, 7, "App Backend");
      const projectRow = await createProject("app");
      const teamRow = await createTeam(projectRow.id, "Backend");
      await insertRule(githubTeam("7"), {
        subjectType: "team",
        subjectId: teamRow.id,
        level: "member",
      });
      await assignRepo(projectRow.id, teamRow.id, "Solvro/app", 42);
      await scanGithub();
      expect(await discrepancyKinds()).toContain("repo_permission_mismatch");

      await db.delete(teamRepository);

      expect(await discrepancyKinds()).not.toContain(
        "repo_permission_mismatch",
      );
    });

    it("previews a changed permission level of an assigned repository", async () => {
      const { teamRow, repo, board } = await setupAssigned("push");
      const change = async (tx: Transaction) => {
        await tx
          .update(teamRepository)
          .set({ permission: "maintain" })
          .where(eq(teamRepository.teamId, teamRow.id));
      };
      const preview = await previewAccessChanges(change, {
        memberIds: [],
        permissions: board,
      });
      expect(preview.providers[0].operations).toEqual([
        expect.objectContaining({
          kind: "set_target_permission",
          level: "maintain",
          previousLevel: "push",
        }),
      ]);
      expect(repo.githubRepoId).toBe("42");
    });

    it("previews a removal after the repository is unassigned and applies it", async () => {
      const { board } = await setupAssigned("push");
      const preview = await previewAccessChanges(unassignAll, {
        memberIds: [],
        permissions: board,
      });
      expect(preview.providers[0].operations).toEqual([
        expect.objectContaining({
          kind: "set_target_permission",
          level: null,
          previousLevel: "push",
          grantee: { provider: "github", kind: "github_team", id: "7" },
        }),
      ]);
      const { executions } = await commitWithAccessChanges(unassignAll, {
        memberIds: [],
        permissions: board,
        approved: {
          github: {
            apply: true,
            fingerprint: preview.providers[0].fingerprint,
          },
        },
        origin: "team.repositories.update",
      });
      expect(executions).toHaveLength(1);
      expect(world.teamRepos.get(7)?.has("Solvro/app")).toBe(false);
    });

    it("expects the highest level when two HRownik teams share a GitHub team", async () => {
      addTeam(world, 7, "App Shared");
      const projectRow = await createProject("app");
      const first = await createTeam(projectRow.id, "One");
      const second = await createTeam(projectRow.id, "Two");
      for (const row of [first, second]) {
        await insertRule(githubTeam("7"), {
          subjectType: "team",
          subjectId: row.id,
          level: "member",
        });
      }
      await assignRepo(projectRow.id, first.id, "Solvro/app", 42, "pull");
      const [repo] = await db.select().from(projectRepository);
      await db.insert(teamRepository).values({
        teamId: second.id,
        projectRepositoryId: repo.id,
        permission: "maintain",
      });
      await scanGithub();

      const all = await getDiscrepancies({ provider: "github" });
      const mismatches = all.filter(
        ({ kind }) => kind === "repo_permission_mismatch",
      );
      expect(mismatches).toHaveLength(1);
      expect(mismatches[0].operations[0]).toMatchObject({ level: "maintain" });
    });

    it("shows expected and actual permissions per repository and marks problems", async () => {
      addMember(world, 2, "visitor");
      addTeam(world, 7, "App Backend");
      addTeam(world, 8, "App Web");
      const projectRow = await createProject("app");
      const backend = await createTeam(projectRow.id, "Backend");
      const web = await createTeam(projectRow.id, "Web");
      for (const [teamId, githubId] of [
        [backend.id, "7"],
        [web.id, "8"],
      ]) {
        await insertRule(githubTeam(githubId), {
          subjectType: "team",
          subjectId: teamId,
          level: "member",
        });
      }
      await assignRepo(projectRow.id, backend.id, "Solvro/app", 42, "push");
      await assignRepo(projectRow.id, web.id, "Solvro/site", 43, "push");
      world.teamRepos.set(7, new Map([["Solvro/app", "admin"]]));
      world.teamRepos.set(8, new Map([["Solvro/site", "push"]]));
      world.repoCollaborators.set("Solvro/site", new Map([[2, "push"]]));
      await scanGithub();

      const { known, repos } = await loadRepoAccess();

      expect(known).toBe(true);
      expect(repos["42"].teams).toEqual([
        expect.objectContaining({
          label: "App Backend",
          expected: "push",
          actual: "admin",
          mismatch: true,
        }),
      ]);
      expect(repos["43"].teams).toEqual([
        expect.objectContaining({
          expected: "push",
          actual: "push",
          mismatch: false,
        }),
      ]);
      expect(repos["43"].direct).toEqual([{ name: "@visitor", level: "push" }]);
      expect([hasRepoIssue(repos["42"]), hasRepoIssue(repos["43"])]).toEqual([
        true,
        true,
      ]);
      expect(hasRepoIssue({ ...repos["43"], direct: [] })).toBe(false);
    });

    it("keeps a permission a webhook stored while the scan was reading", async () => {
      await setupAssigned("push");
      const read = vi.mocked(githubOrg.listTeamRepos).getMockImplementation();
      vi.mocked(githubOrg.listTeamRepos).mockImplementation(async (slug) => {
        const stale = (await read?.(slug)) ?? [];
        await handleGithubWebhook("team", {
          action: "added_to_repository",
          organization: { login: "Solvro" },
          team: { id: 7 },
          repository: { id: 42, permissions: { maintain: true } },
        });
        return stale;
      });

      await scanGithub();

      const rows = await db.select().from(githubTeamRepoPermission);
      expect(rows.map((row) => row.permission)).toEqual(["maintain"]);
    });

    it("reports no mismatch when team repositories could not be read", async () => {
      addTeam(world, 7, "App Backend");
      const projectRow = await createProject("app");
      const teamRow = await createTeam(projectRow.id, "Backend");
      await insertRule(githubTeam("7"), {
        subjectType: "team",
        subjectId: teamRow.id,
        level: "member",
      });
      await assignRepo(projectRow.id, teamRow.id, "Solvro/app", 42);
      vi.mocked(githubOrg.listTeamRepos).mockRejectedValue(
        new RequestError("denied", 403, {
          request: {
            method: "GET",
            url: "https://api.github.com",
            headers: {},
          },
        }),
      );
      await scanGithub();
      expect(await discrepancyKinds()).not.toContain(
        "repo_permission_mismatch",
      );
    });

    it("lists direct collaborators of project repositories and removes them on request", async () => {
      addMember(world, 1, "owner", "admin");
      addMember(world, 2, "visitor");
      addTeam(world, 7, "App Backend");
      const projectRow = await createProject("app");
      const teamRow = await createTeam(projectRow.id, "Backend");
      await assignRepo(projectRow.id, teamRow.id, "Solvro/app", 42);
      world.repoCollaborators.set(
        "Solvro/app",
        new Map([
          [1, "admin"],
          [2, "push"],
        ]),
      );
      await scanGithub();

      const all = await getDiscrepancies({ provider: "github" });
      const direct = all.filter(({ kind }) => kind === "direct_repo_access");
      // Owners are protected.
      expect(direct.map(({ account }) => account?.handle)).toEqual(["visitor"]);

      const [operation] = direct[0].operations;
      const result = await githubAccessProvider.execute(executable(operation), {
        triggeredByMemberId: null,
      });
      expect(result.status).toBe("succeeded");
      expect(world.repoCollaborators.get("Solvro/app")?.has(2)).toBe(false);
      const visitor = await accountOf("2");
      expect(
        await db.query.externalMembership.findMany({
          where: eq(externalMembership.externalAccountId, visitor.id),
        }),
      ).toEqual([expect.objectContaining({ targetKind: "github_org" })]);
    });

    it("previews the permission of a newly assigned repository, applies it when approved and leaves the mismatch otherwise", async () => {
      addTeam(world, 7, "App Backend");
      const projectRow = await createProject("app");
      const teamRow = await createTeam(projectRow.id, "Backend");
      await insertRule(githubTeam("7"), {
        subjectType: "team",
        subjectId: teamRow.id,
        level: "member",
      });
      const [repo] = await db
        .insert(projectRepository)
        .values({
          projectId: projectRow.id,
          githubRepoFullName: "Solvro/app",
          githubRepoId: "42",
        })
        .returning();
      world.repoIds.set("Solvro/app", 42);
      await scanGithub();
      const board = await getMemberPermissions(await getAdminMemberId());
      const assign = async (tx: Transaction) => {
        await tx.insert(teamRepository).values({
          teamId: teamRow.id,
          projectRepositoryId: repo.id,
          permission: "push",
        });
      };

      const preview = await previewAccessChanges(assign, {
        memberIds: [],
        permissions: board,
      });
      expect(preview.providers[0].operations).toEqual([
        expect.objectContaining({
          kind: "set_target_permission",
          level: "push",
          grantee: { provider: "github", kind: "github_team", id: "7" },
          target: { provider: "github", kind: "github_repo", id: "42" },
        }),
      ]);

      await commitWithAccessChanges(assign, {
        memberIds: [],
        permissions: board,
        approved: {
          github: {
            apply: false,
            fingerprint: preview.providers[0].fingerprint,
          },
        },
        origin: "team.repositories.assign",
      });
      expect(world.teamRepos.get(7)?.get("Solvro/app")).toBeUndefined();
      expect(await discrepancyKinds()).toContain("repo_permission_mismatch");

      await db.delete(teamRepository);
      const again = await previewAccessChanges(assign, {
        memberIds: [],
        permissions: board,
      });
      const { executions } = await commitWithAccessChanges(assign, {
        memberIds: [],
        permissions: board,
        approved: {
          github: { apply: true, fingerprint: again.providers[0].fingerprint },
        },
        origin: "team.repositories.assign",
      });
      expect(executions).toHaveLength(1);
      expect(world.teamRepos.get(7)?.get("Solvro/app")).toBe("push");
    });
  });

  describe("delegated teams", () => {
    it("lets a project leader add an org member to the team but blocks the add that would invite an outsider to the organisation", async () => {
      addMember(world, 1, "owner", "admin");
      addTeam(world, 7, "App Backend");
      const projectRow = await createProject("app");
      const teamRow = await createTeam(projectRow.id, "Backend");
      await insertRule(githubTeam("7"), {
        subjectType: "team",
        subjectId: teamRow.id,
        level: "member",
      });
      // Only people a rule expects in the organization may be invited.
      await insertRule(
        { provider: "github", kind: "github_org", id: "Solvro" },
        { subjectType: "member_status", statuses: ["active"] },
      );
      const memberId = await createTestMember("Jan", "active");
      await db
        .update(member)
        .set({ githubUsername: "outsider" })
        .where(eq(member.id, memberId));
      addUser(world, 99, "outsider");
      await scanGithub();
      const role = await db.query.roleDefinition.findFirst({
        where: (table, { eq: equals }) => equals(table.name, "programista"),
      });
      const leader: MemberPermissions = {
        memberId: await createProjectLeader(projectRow.id),
        grants: new Set(),
        leadProjectIds: [projectRow.id],
      };
      const addToTeam = async (tx: Transaction) => {
        await tx.insert(teamMember).values({
          teamId: teamRow.id,
          memberId,
          roleDefinitionId: role?.id ?? "",
        });
      };

      const preview = await previewAccessChanges(addToTeam, {
        memberIds: [memberId],
        permissions: leader,
      });
      const [github] = preview.providers;
      // Adding an outsider to a team also invites them: board only.
      expect(github.operations).toEqual([]);
      expect(
        github.blocked.map(({ operation, reason }) => [
          operation.kind,
          operation.precondition,
          operation.requires,
          reason,
        ]),
      ).toEqual([["add", "sends_invite", "board", "unauthorized"]]);

      await commitWithAccessChanges(addToTeam, {
        memberIds: [memberId],
        permissions: leader,
        approved: {
          github: { apply: true, fingerprint: github.fingerprint },
        },
        origin: "team.member.add",
      });
      // The HRownik change is saved, nothing was sent to GitHub.
      expect(await db.select().from(teamMember)).toHaveLength(1);
      expect(world.teamMembers.get(7)?.size ?? 0).toBe(0);
      expect(await discrepancyKinds()).toContain("missing_access");
    });

    it("never offers a team add that would invite without an organization rule", async () => {
      addMember(world, 1, "owner", "admin");
      addTeam(world, 7, "App Backend");
      const projectRow = await createProject("app");
      const teamRow = await createTeam(projectRow.id, "Backend");
      await insertRule(githubTeam("7"), {
        subjectType: "team",
        subjectId: teamRow.id,
        level: "member",
      });
      const memberId = await createTestMember("Jan", "active");
      await db
        .update(member)
        .set({ githubUsername: "outsider" })
        .where(eq(member.id, memberId));
      addUser(world, 99, "outsider");
      await scanGithub();
      const preview = await previewAccessChanges(
        async (tx) => join(teamRow.id, memberId, tx),
        {
          memberIds: [memberId],
          permissions: await getMemberPermissions(await getAdminMemberId()),
        },
      );
      const [github] = preview.providers;
      expect(github.operations).toEqual([]);
      expect(
        github.blocked.map(({ operation, reason }) => [
          operation.precondition,
          reason,
        ]),
      ).toEqual([["no_org_rule", "precondition"]]);
      expect(world.writes).toEqual([]);

      // With a membership rule that leaves this person out, nothing is planned.
      await insertRule(
        { provider: "github", kind: "github_org", id: "Solvro" },
        { subjectType: "member_status", statuses: ["honorary"] },
      );
      const after = await previewAccessChanges(
        async (tx) => join(teamRow.id, memberId, tx),
        {
          memberIds: [memberId],
          permissions: await getMemberPermissions(await getAdminMemberId()),
        },
      );
      expect(after.providers[0].operations).toEqual([]);
      expect(after.providers[0].blocked).toEqual([]);
    });

    it("lets the project leader apply the team add for someone already in the organisation", async () => {
      addMember(world, 10, "jan");
      addTeam(world, 7, "App Backend");
      const projectRow = await createProject("app");
      const teamRow = await createTeam(projectRow.id, "Backend");
      await insertRule(githubTeam("7"), {
        subjectType: "team",
        subjectId: teamRow.id,
        level: "member",
      });
      const memberId = await createTestMember("Jan", "active");
      await db
        .update(member)
        .set({ githubUsername: "jan" })
        .where(eq(member.id, memberId));
      await scanGithub();
      const leader: MemberPermissions = {
        memberId: await createProjectLeader(projectRow.id),
        grants: new Set(),
        leadProjectIds: [projectRow.id],
      };
      const role = await db.query.roleDefinition.findFirst({
        where: (table, { eq: equals }) => equals(table.name, "programista"),
      });
      const addToTeam = async (tx: Transaction) => {
        await tx.insert(teamMember).values({
          teamId: teamRow.id,
          memberId,
          roleDefinitionId: role?.id ?? "",
        });
      };
      const preview = await previewAccessChanges(addToTeam, {
        memberIds: [memberId],
        permissions: leader,
      });
      expect(describeOps(preview.providers[0].operations)).toEqual(["add 7"]);
      expect(preview.providers[0].blocked).toEqual([]);
    });
  });

  describe("team membership", () => {
    it("keeps a team while another reason holds and follows a rename on GitHub", async () => {
      addMember(world, 10, "jan");
      addTeam(world, 5, "Backend");
      const memberId = await createTestMember("Jan", "active");
      await db
        .update(member)
        .set({ githubUsername: "jan" })
        .where(eq(member.id, memberId));
      await insertRule(githubTeam("5"), {
        subjectType: "member_status",
        statuses: ["active", "honorary"],
        level: "member",
      });
      await insertRule(githubTeam("5"), {
        subjectType: "section",
        subjectId: "00000000-0000-0000-0000-000000000000",
        level: "member",
      }).catch(() => null);
      putInTeam(world, 5, 10);
      await scanGithub();

      const board = await getMemberPermissions(await getAdminMemberId());
      const preview = await previewAccessChanges(
        async (tx: Transaction) => {
          await tx
            .update(member)
            .set({ status: "honorary" })
            .where(eq(member.id, memberId));
        },
        { memberIds: [memberId], permissions: board },
      );
      // Two statuses grant the team, so honorary keeps it.
      expect(preview.providers[0].operations).toEqual([]);

      // The team is renamed on GitHub: the stored slug is stale.
      const renamed = world.teams[0];
      renamed.slug = "backend-v2";
      renamed.name = "Backend v2";
      const result = await githubAccessProvider.execute(
        {
          id: "op",
          attempt: 1,
          actual: null,
          provider: "github",
          kind: "set_level",
          target: githubTeam("5"),
          account: {
            accountId: null,
            externalId: "10",
            handle: "jan",
            displayName: null,
          },
          memberId,
          level: "maintainer",
          previousLevel: "member",
          grantee: null,
          precondition: null,
          requires: "board",
          reasons: [],
        },
        { triggeredByMemberId: null },
      );
      expect(result.status).toBe("succeeded");
      expect(world.teamMembers.get(5)?.get(10)).toBe("maintainer");
    });

    it("keeps the parent project team when leaving one sub-team, and removes everything when the project completes", async () => {
      addMember(world, 10, "jan");
      addTeam(world, 1, "App");
      addTeam(world, 2, "App Backend", 1);
      addTeam(world, 3, "App UI", 1);
      const projectRow = await createProject("app");
      const backend = await createTeam(projectRow.id, "Backend");
      const ui = await createTeam(projectRow.id, "UI");
      await insertRule(githubTeam("1"), {
        subjectType: "project",
        subjectId: projectRow.id,
        level: "member",
      });
      await insertRule(githubTeam("2"), {
        subjectType: "team",
        subjectId: backend.id,
        level: "member",
      });
      await insertRule(githubTeam("3"), {
        subjectType: "team",
        subjectId: ui.id,
        level: "member",
      });
      const memberId = await createTestMember("Jan", "active");
      await db
        .update(member)
        .set({ githubUsername: "jan" })
        .where(eq(member.id, memberId));
      await join(backend.id, memberId);
      await join(ui.id, memberId);
      for (const id of [1, 2, 3]) {
        putInTeam(world, id, 10);
      }
      await scanGithub();
      const board = await getMemberPermissions(await getAdminMemberId());
      const leaving = await previewAccessChanges(
        async (tx: Transaction) => {
          await tx.delete(teamMember).where(eq(teamMember.teamId, backend.id));
        },
        { memberIds: [memberId], permissions: board },
      );
      expect(describeOps(leaving.providers[0].operations)).toEqual([
        "remove 2",
      ]);

      const completing = await previewAccessChanges(
        async (tx: Transaction) => {
          await tx
            .update(project)
            .set({ status: "completed" })
            .where(eq(project.id, projectRow.id));
        },
        { memberIds: [memberId], permissions: board },
      );
      expect(describeOps(completing.providers[0].operations)).toEqual([
        "remove 1",
        "remove 2",
        "remove 3",
      ]);
    });
  });
});
