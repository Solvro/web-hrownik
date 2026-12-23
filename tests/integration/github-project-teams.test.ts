import { and, eq } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { keepRepoPermission } from "@/actions/access";
import { createMissingProjectTeams } from "@/actions/github";
import { createProject, createTeam } from "@/actions/projects";
import { db } from "@/db";
import {
  accessEvent,
  accessException,
  accessRule,
  accessTarget,
} from "@/db/schema/access";
import {
  githubTeamRepoPermission,
  projectRepository,
  teamRepository,
} from "@/db/schema/github";
import { project, team, teamMember } from "@/db/schema/projects";
import { roleAssignment } from "@/db/schema/roles";
import { computeDelegations } from "@/lib/access/authorization";
import { targetKey } from "@/lib/access/catalog";
import { computeExpectedAccessForMembers } from "@/lib/access/expected";
import { loadMemberFacts } from "@/lib/access/facts";
import { loadProjectTeamSetups } from "@/lib/access/github-teams-view";
import {
  isRepoPermissionStillNeeded,
  listRepoMismatchOperations,
  loadExpectedRepoPermissions,
} from "@/lib/access/providers/github-repos";
import {
  deleteRulesForSubject,
  loadAccessRules,
  loadProviderSnapshot,
  loadTeamProjects,
} from "@/lib/access/state";
import * as githubOrg from "@/lib/integrations/github-org";
import type { ActionResult, OrgTeam } from "@/lib/integrations/github-org";

import { githubTeam } from "../fixtures/access";
import {
  createTestMember,
  insertRule,
  resetAccessTables,
} from "./access-helpers";
import { createProjectLeader, getAdminMemberId } from "./helpers";

const current = vi.hoisted(() => ({ memberId: "" }));
const github = vi.hoisted(() => ({ configured: true }));

vi.mock("@/lib/current-member", () => ({
  getCurrentMember: async () => ({
    id: current.memberId === "" ? await getAdminMemberId() : current.memberId,
  }),
}));
vi.mock("@/lib/integrations/github", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/integrations/github")>()),
  isGithubConfigured: () => github.configured,
  getGithubOrgName: () => "Solvro",
}));
vi.mock("@/lib/integrations/github-org", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/integrations/github-org")>()),
  createOrgTeam: vi.fn(),
  listOrgTeams: vi.fn(),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({
  redirect: (path: string) => {
    throw new Error(`NEXT_REDIRECT ${path}`);
  },
}));

let nextId = 5000;
let orgTeams: OrgTeam[] = [];

async function resetWorld() {
  await resetAccessTables();
  await db.delete(githubTeamRepoPermission);
  current.memberId = "";
  github.configured = true;
  orgTeams = [];
  // The same array the created teams are pushed to.
  vi.mocked(githubOrg.listOrgTeams).mockResolvedValue(orgTeams);
  vi.mocked(githubOrg.createOrgTeam).mockReset();
  // eslint-disable-next-line @typescript-eslint/require-await
  vi.mocked(githubOrg.createOrgTeam).mockImplementation(async (input) => {
    nextId += 1;
    const created: OrgTeam = {
      id: nextId,
      nodeId: `node-${String(nextId)}`,
      name: input.name,
      slug: input.name,
      parentId: input.parentTeamId ?? null,
      privacy: "closed",
    };
    orgTeams.push(created);
    const result: OrgTeam & ActionResult = { ...created, alreadyDone: false };
    return result;
  });
}

const unique = (prefix: string) => `${prefix}-${randomUUID().slice(0, 8)}`;

async function insertProject() {
  const slug = unique("lead");
  const [row] = await db
    .insert(project)
    .values({ name: slug, slug })
    .returning();
  return row;
}

async function roleId(name: string) {
  const role = await db.query.roleDefinition.findFirst({
    where: (table, { eq: equals }) => equals(table.name, name),
  });
  if (role === undefined) {
    throw new Error(`No role ${name}`);
  }
  return role.id;
}

async function joinTeam(projectId: string, memberId: string, role: string) {
  const [teamRow] = await db
    .insert(team)
    .values({ projectId, name: unique("team") })
    .returning();
  const [membership] = await db
    .insert(teamMember)
    .values({
      teamId: teamRow.id,
      memberId,
      roleDefinitionId: await roleId(role),
    })
    .returning();
  return { teamRow, membership };
}

async function expectedReasons(memberId: string, githubTeamId: string) {
  const facts = await loadMemberFacts(db, [memberId]);
  const grant = computeExpectedAccessForMembers(
    facts,
    await loadAccessRules(db),
  ).find(({ target }) => target.id === githubTeamId);
  return grant?.reasons.map(({ label }) => label).toSorted() ?? [];
}

async function mapLeaders(projectId: string, githubTeamId: string) {
  await insertRule(githubTeam(githubTeamId), {
    subjectType: "project_leads",
    subjectId: projectId,
    level: "member",
  });
}

describe("leaders of a project as a rule subject", () => {
  beforeEach(resetWorld);

  it("follows lead roles in teams and project-wide, with every reason", async () => {
    const projectRow = await insertProject();
    await mapLeaders(projectRow.id, "900");
    const memberId = await createTestMember("Liderka", "active");
    expect(await expectedReasons(memberId, "900")).toEqual([]);

    const developer = await joinTeam(projectRow.id, memberId, "programista");
    expect(await expectedReasons(memberId, "900")).toEqual([]);

    const lead = await joinTeam(projectRow.id, memberId, "Tech Lead");
    const [owner] = await db
      .insert(roleAssignment)
      .values({
        memberId,
        roleDefinitionId: await roleId("Product Owner"),
        projectId: projectRow.id,
      })
      .returning();
    expect(await expectedReasons(memberId, "900")).toEqual(
      [
        `lider projektu ${projectRow.name}: Product Owner`,
        `lider projektu ${projectRow.name}: Tech Lead w zespole ${lead.teamRow.name}`,
      ].toSorted(),
    );
    expect(developer.teamRow.id).not.toBe(lead.teamRow.id);

    await db
      .update(teamMember)
      .set({ leftAt: new Date() })
      .where(eq(teamMember.id, lead.membership.id));
    expect(await expectedReasons(memberId, "900")).toHaveLength(1);
    await db
      .update(roleAssignment)
      .set({ endedAt: new Date() })
      .where(eq(roleAssignment.id, owner.id));
    expect(await expectedReasons(memberId, "900")).toEqual([]);
  });

  it("ends with the project, delegates to it and is removed with it", async () => {
    const projectRow = await insertProject();
    await mapLeaders(projectRow.id, "901");
    await db.insert(accessTarget).values({
      provider: "github",
      kind: "github_team",
      externalId: "902",
      label: "x",
    });
    await db
      .update(accessTarget)
      .set({ seenAt: new Date() })
      .where(eq(accessTarget.externalId, "901"));
    const delegations = async () => {
      const snapshot = await loadProviderSnapshot(db, "github");
      return computeDelegations({
        rules: await loadAccessRules(db),
        targets: snapshot.targets,
        teamProjects: await loadTeamProjects(db),
        hasElevatedPermissions: () => false,
      });
    };
    const key = targetKey(githubTeam("901"));
    const enabled = await delegations();
    expect(enabled.get(key)).toBe(projectRow.id);
    await db
      .update(accessTarget)
      .set({ delegationDisabled: true })
      .where(eq(accessTarget.externalId, "901"));
    const disabled = await delegations();
    expect(disabled.has(key)).toBe(false);

    const leader = await createProjectLeader(projectRow.id);
    expect(await expectedReasons(leader, "901")).toHaveLength(1);
    await db
      .update(project)
      .set({ status: "completed" })
      .where(eq(project.id, projectRow.id));
    expect(await expectedReasons(leader, "901")).toEqual([]);

    await db.transaction(async (tx) =>
      deleteRulesForSubject(tx, "project", projectRow.id),
    );
    expect(await db.select().from(accessRule)).toEqual([]);
  });
});

/** A team and a leaders' team, both holding one repository on GitHub. */
async function setupRepo() {
  const projectRow = await insertProject();
  const [teamRow] = await db
    .insert(team)
    .values({ projectId: projectRow.id, name: "Backend" })
    .returning();
  const repoId = String(Math.floor(Math.random() * 1e9));
  const [repo] = await db
    .insert(projectRepository)
    .values({
      projectId: projectRow.id,
      githubRepoFullName: `Solvro/${projectRow.slug}`,
      githubRepoId: repoId,
    })
    .returning();
  await db
    .insert(teamRepository)
    .values({ teamId: teamRow.id, projectRepositoryId: repo.id });
  await insertRule(githubTeam("11"), {
    subjectType: "team",
    subjectId: teamRow.id,
    level: "member",
  });
  await mapLeaders(projectRow.id, "12");
  await db.insert(accessTarget).values([
    {
      provider: "github",
      kind: "github_org",
      externalId: "Solvro",
      label: "Solvro",
      metadata: { repoPermissions: true },
    },
  ]);
  await db
    .update(accessTarget)
    .set({ seenAt: new Date() })
    .where(eq(accessTarget.kind, "github_team"));
  const holds = async (permissions: Record<string, string>) => {
    await db.delete(githubTeamRepoPermission);
    await db.insert(githubTeamRepoPermission).values(
      Object.entries(permissions).map(([teamId, permission]) => ({
        teamId,
        repoId,
        permission,
      })),
    );
  };
  const setStatus = async (status: "active" | "completed" | "suspended") =>
    db.update(project).set({ status }).where(eq(project.id, projectRow.id));
  const suggested = async () => {
    const { targets } = await loadProviderSnapshot(db, "github");
    const operations = await listRepoMismatchOperations(db, targets);
    return operations
      .map(({ grantee, level }) => `${grantee?.id ?? ""} → ${String(level)}`)
      .toSorted();
  };
  return { projectRow, repoId, holds, setStatus, suggested };
}

async function suggestionFor(teamId: string) {
  const { targets } = await loadProviderSnapshot(db, "github");
  const operations = await listRepoMismatchOperations(db, targets);
  const found = operations.find(({ grantee }) => grantee?.id === teamId);
  if (found === undefined) {
    throw new Error("No change suggested.");
  }
  return found;
}

describe("repository permissions of project teams", () => {
  beforeEach(resetWorld);

  it("expects maintain for the leaders' team on every project repository", async () => {
    const { repoId, holds, suggested } = await setupRepo();
    await holds({ 11: "push", 12: "admin" });
    expect(await suggested()).toEqual(["12 → maintain"]);
    const expected = await loadExpectedRepoPermissions();
    expect(expected.map(({ permission }) => permission)).not.toContain("admin");
    expect(expected).toContainEqual(
      expect.objectContaining({ teamId: "12", repoId, leads: true }),
    );
  });

  it("caps a completed project at pull, keeps a suspended one and restores on reopening", async () => {
    const { holds, setStatus, suggested } = await setupRepo();
    await holds({ 11: "push", 12: "maintain" });
    await setStatus("suspended");
    expect(await suggested()).toEqual([]);

    await setStatus("completed");
    expect(await suggested()).toEqual(["11 → pull", "12 → pull"]);
    // Less than pull, or nothing at all, is fine: nothing is granted.
    await holds({ 11: "pull" });
    expect(await suggested()).toEqual([]);

    await setStatus("active");
    expect(await suggested()).toEqual(["11 → push", "12 → maintain"]);
  });

  it("drops a queued lowering after the project is reopened", async () => {
    const { holds, setStatus } = await setupRepo();
    await holds({ 11: "push" });
    await setStatus("completed");
    const lowering = await suggestionFor("11");
    expect(await isRepoPermissionStillNeeded(lowering)).toBe(true);
    await setStatus("active");
    expect(await isRepoPermissionStillNeeded(lowering)).toBe(false);
  });

  it("keeps a permission on „Zostaw”, which only the board may choose", async () => {
    const { projectRow, repoId, holds, setStatus, suggested } =
      await setupRepo();
    await holds({ 11: "push", 12: "maintain" });
    await setStatus("completed");

    current.memberId = await createProjectLeader(projectRow.id);
    await expect(
      keepRepoPermission({ teamId: "11", repoId, reason: "bo tak" }),
    ).rejects.toThrow();
    expect(await db.select().from(accessException)).toEqual([]);

    current.memberId = "";
    await keepRepoPermission({ teamId: "11", repoId, reason: "utrzymanie" });
    expect(await suggested()).toEqual(["12 → pull"]);
    const events = await db
      .select()
      .from(accessEvent)
      .where(eq(accessEvent.action, "exception.create"));
    expect(events).toHaveLength(1);
  });
});

function projectInput(slug: string) {
  return {
    name: slug,
    slug,
    status: "active" as const,
    startedAt: "",
    visibility: "internal" as const,
    productionUrl: "",
    driveFolderUrl: "",
    projectCardDriveUrl: "",
    reportDriveUrl: "",
    leaderboardLimit: 5,
    leaderboardIncludeExternal: true,
    leaderboardIncludeBots: false,
    repositoryIds: [],
    projectRoles: [],
  };
}

async function savedProject(slug: string) {
  return db.query.project.findFirst({ where: eq(project.slug, slug) });
}

async function rulesOf(subjectId: string) {
  const rows = await db
    .select()
    .from(accessRule)
    .where(and(eq(accessRule.subjectId, subjectId)));
  return rows.map(({ subjectType, targetLabel }) => [subjectType, targetLabel]);
}

describe("creating GitHub teams with a project or team", () => {
  beforeEach(resetWorld);

  it("creates the parent and leaders' teams and maps the leaders when asked", async () => {
    const slug = unique("new");
    const result = await createProject(projectInput(slug), {
      createGithubTeams: true,
    });
    expect(result).toEqual({
      redirectTo: `/projects/${slug}`,
      githubTeamsCreated: true,
    });
    expect(orgTeams.map(({ name }) => name)).toEqual([slug, `${slug}-leads`]);
    expect(orgTeams[1].parentId).toBe(orgTeams[0].id);
    const row = await savedProject(slug);
    expect(await rulesOf(row?.id ?? "")).toEqual([
      ["project_leads", `${slug}-leads`],
    ]);
  });

  it("saves only in HRownik when not asked", async () => {
    const slug = unique("plain");
    await expect(createProject(projectInput(slug))).rejects.toThrow(
      `NEXT_REDIRECT /projects/${slug}`,
    );
    expect(await savedProject(slug)).toBeDefined();
    expect(githubOrg.createOrgTeam).not.toHaveBeenCalled();
    expect(await db.select().from(accessRule)).toEqual([]);
  });

  it("keeps the saved project when GitHub fails and offers it again", async () => {
    const slug = unique("fail");
    vi.mocked(githubOrg.createOrgTeam).mockRejectedValueOnce(new Error("503"));
    const result = await createProject(projectInput(slug), {
      createGithubTeams: true,
    });
    expect(result.githubTeamsCreated).toBe(false);
    const row = await savedProject(slug);
    const setups = await loadProjectTeamSetups();
    expect(
      setups
        .find(({ projectId }) => projectId === row?.id)
        ?.missing.map(({ name }) => name),
    ).toEqual([slug, `${slug}-leads`]);

    await createMissingProjectTeams(row?.id ?? "");
    await createMissingProjectTeams(row?.id ?? "");
    expect(orgTeams).toHaveLength(2);
    expect(await rulesOf(row?.id ?? "")).toHaveLength(1);
    const after = await loadProjectTeamSetups();
    expect(after.map(({ projectId }) => projectId)).not.toContain(row?.id);
  });

  it("refuses before saving without the permission or the integration", async () => {
    const projectRow = await insertProject();
    const leader = await createProjectLeader(projectRow.id);
    current.memberId = leader;
    await expect(
      createTeam(
        projectRow.id,
        { name: "Frontend" },
        { createGithubTeams: true },
      ),
    ).rejects.toThrow("tylko zarząd");
    current.memberId = "";
    github.configured = false;
    const slug = unique("off");
    await expect(
      createProject(projectInput(slug), { createGithubTeams: true }),
    ).rejects.toThrow("nie jest skonfigurowana");
    expect(await savedProject(slug)).toBeUndefined();
    expect(
      await db.select().from(team).where(eq(team.projectId, projectRow.id)),
    ).toEqual([]);
  });

  it("creates and maps a new team's GitHub team, keeping the team on failure", async () => {
    const projectRow = await insertProject();
    const created = await createTeam(
      projectRow.id,
      { name: "Frontend" },
      { createGithubTeams: true },
    );
    expect(created.githubTeamsCreated).toBe(true);
    expect(orgTeams.map(({ name }) => name)).toEqual([
      projectRow.slug,
      `${projectRow.slug}-frontend`,
    ]);
    const frontend = await db.query.team.findFirst({
      where: eq(team.projectId, projectRow.id),
    });
    expect(await rulesOf(frontend?.id ?? "")).toEqual([
      ["team", `${projectRow.slug}-frontend`],
    ]);

    vi.mocked(githubOrg.createOrgTeam).mockRejectedValueOnce(new Error("503"));
    const failed = await createTeam(
      projectRow.id,
      { name: "Mobile" },
      { createGithubTeams: true },
    );
    expect(failed.githubTeamsCreated).toBe(false);
    const teams = await db
      .select()
      .from(team)
      .where(eq(team.projectId, projectRow.id));
    expect(teams).toHaveLength(2);
  });
});
