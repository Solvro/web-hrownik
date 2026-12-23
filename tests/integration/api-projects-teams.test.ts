import { asc, desc, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { PATCH as patchProjectRoute } from "@/app/api/v1/projects/[id]/route";
import { POST as postTeamRoute } from "@/app/api/v1/projects/[id]/teams/route";
import { POST as postProjectRoute } from "@/app/api/v1/projects/route";
import { PATCH as patchMembershipRoute } from "@/app/api/v1/team-memberships/[id]/route";
import { POST as postMembershipRoute } from "@/app/api/v1/teams/[id]/members/route";
import { PATCH as patchTeamRoute } from "@/app/api/v1/teams/[id]/route";
import { db } from "@/db";
import { accessOperationBatch } from "@/db/schema/access";
import { apiAuditEvent, apiKey } from "@/db/schema/api-keys";
import { projectRepository } from "@/db/schema/github";
import { project, projectStatus, team, teamMember } from "@/db/schema/projects";
import { roleAssignment, roleDefinition } from "@/db/schema/roles";
import {
  registerAccessProvider,
  unregisterAccessProvider,
} from "@/lib/access/providers/registry";

import { discordRole } from "../fixtures/access";
import type { FakeProvider } from "../fixtures/fake-access-provider";
import { createFakeProvider } from "../fixtures/fake-access-provider";
import {
  createTestMember,
  insertRule,
  linkAccount,
  membershipsOf,
  resetAccessTables,
} from "./access-helpers";
import { apiRequest, createTestApiKey, routeContext } from "./api-helpers";
import {
  createMemberWithoutGrants,
  createProjectLeader,
  getAdminMemberId,
  resetMembersAndSections,
} from "./helpers";

const revalidated = vi.hoisted(() => ({ paths: [] as string[] }));
vi.mock("next/cache", () => ({
  revalidatePath: (path: string) => {
    revalidated.paths.push(path);
  },
}));

interface Reply {
  status: number;
  body: {
    status?: string;
    code?: string;
    data?: Record<string, unknown> & { id: string };
    issues?: { path: string }[];
    platforms?: {
      platform: string;
      fingerprint: string;
      operations: { description: string }[];
    }[];
  };
}

let secret: string;
let projectId: string;
let teamId: string;

type IdRoute = (
  request: Request,
  context: ReturnType<typeof routeContext>,
) => Promise<Response>;

async function read(response: Response): Promise<Reply> {
  return {
    status: response.status,
    body: (await response.json()) as Reply["body"],
  };
}

async function call(
  route: IdRoute,
  id: string,
  body: unknown,
  key = secret,
): Promise<Reply> {
  return read(
    await route(
      apiRequest("/", { method: "POST", secret: key, body }),
      routeContext(id),
    ),
  );
}

async function postProject(body: unknown, key = secret): Promise<Reply> {
  return read(
    await postProjectRoute(
      apiRequest("/projects", { method: "POST", secret: key, body }),
    ),
  );
}

async function findProject(id = projectId) {
  return db.query.project.findFirst({ where: eq(project.id, id) });
}

async function history(id = projectId) {
  const rows = await db.query.projectStatus.findMany({
    where: eq(projectStatus.projectId, id),
    orderBy: asc(projectStatus.createdAt),
  });
  return rows.map(({ status }) => status);
}

async function roleId(scope: "project_team" | "project" | "section") {
  const role = await db.query.roleDefinition.findFirst({
    where: eq(roleDefinition.scope, scope),
    orderBy: asc(roleDefinition.name),
  });
  return role?.id ?? "";
}

async function namedRoleId(name: string) {
  const role = await db.query.roleDefinition.findFirst({
    where: eq(roleDefinition.name, name),
  });
  return role?.id ?? "";
}

/** Approves exactly the platform changes the reply has shown. */
function approve(reply: Reply) {
  return {
    platforms: {
      discord: {
        apply: true,
        fingerprint: reply.body.platforms?.[0]?.fingerprint,
      },
    },
  };
}

async function lastAudit() {
  return db.query.apiAuditEvent.findFirst({
    orderBy: desc(apiAuditEvent.createdAt),
  });
}

async function reset() {
  await db.delete(apiAuditEvent);
  await db.delete(apiKey);
  await db.delete(project);
  await resetMembersAndSections(["Backend"]);
  await resetAccessTables();
  secret = await createTestApiKey(await getAdminMemberId(), "write");
  const [createdProject] = await db
    .insert(project)
    .values({
      name: "ToPWR",
      slug: "topwr",
      productionUrl: "https://topwr.example.com",
      startedAt: new Date(2024, 0, 10),
    })
    .returning();
  projectId = createdProject.id;
  await db.insert(projectStatus).values({ projectId, status: "active" });
  const [createdTeam] = await db
    .insert(team)
    .values({ projectId, name: "Frontend" })
    .returning();
  teamId = createdTeam.id;
  revalidated.paths = [];
}

describe("creating a project", () => {
  beforeEach(reset);

  it("creates a project with defaults and a first history entry", async () => {
    const { status, body } = await postProject({ name: "Nowy", slug: "nowy" });
    expect(status).toBe(201);
    expect(body.data).toMatchObject({
      name: "Nowy",
      slug: "nowy",
      status: "active",
      visibility: "internal",
      leaderboardLimit: 5,
      leaderboardIncludeExternal: true,
      leaderboardIncludeBots: false,
      endedAt: null,
    });
    expect(body.data?.startedAt).toMatch(/^\d{4}-\d{2}-\d{2}$/u);
    expect(await history(body.data?.id)).toEqual(["active"]);
    expect(await lastAudit()).toMatchObject({
      command: "create_project",
      entityType: "project",
      entityId: body.data?.id,
      changedFields: ["name", "slug"],
      outcome: "saved",
    });
  });

  it.each([
    ["a taken slug", { name: "Nowy", slug: "topwr" }, 409],
    ["an invalid slug", { name: "Nowy", slug: "Nowy Projekt" }, 400],
    [
      "a report of an active project",
      { name: "Nowy", slug: "nowy", reportDriveUrl: "https://example.com/r" },
      400,
    ],
    ["repositories", { name: "Nowy", slug: "nowy", repositoryIds: ["1"] }, 400],
    [
      "an impossible date",
      { name: "N2", slug: "n2", startedAt: "2023-02-29" },
      400,
    ],
    ["an invalid link", { name: "N2", slug: "n2", productionUrl: "abc" }, 400],
  ])("refuses %s", async (_, input, expected) => {
    const { status } = await postProject(input);
    expect(status).toBe(expected);
    expect(await db.query.project.findMany()).toHaveLength(1);
  });

  it("is for the board only, not for project leaders", async () => {
    const key = await createTestApiKey(
      await createProjectLeader(projectId),
      "write",
    );
    const { status } = await postProject({ name: "Nowy", slug: "nowy" }, key);
    expect(status).toBe(403);
  });
});

describe("editing a project", () => {
  beforeEach(reset);

  it("changes only the given field and nothing around the project", async () => {
    const memberId = await createTestMember("Ewa Nowak", "active");
    await db.insert(roleAssignment).values({
      memberId,
      roleDefinitionId: await roleId("project"),
      projectId,
      startedAt: new Date(2024, 1, 1),
    });
    await db.insert(projectRepository).values({
      projectId,
      githubRepoFullName: "Solvro/topwr",
      githubRepoId: "1",
    });
    await db.insert(teamMember).values({
      teamId,
      memberId,
      roleDefinitionId: await roleId("project_team"),
    });
    const around = async () => ({
      roles: await db.query.roleAssignment.findMany({
        where: eq(roleAssignment.projectId, projectId),
      }),
      repositories: await db.query.projectRepository.findMany(),
      teams: await db.query.team.findMany({ with: { members: true } }),
      history: await history(),
    });
    const before = await around();
    const projectBefore = await findProject();

    const { status } = await call(patchProjectRoute, projectId, {
      name: "ToPWR 2",
    });

    expect(status).toBe(200);
    expect(await around()).toEqual(before);
    expect(await findProject()).toEqual({
      ...projectBefore,
      name: "ToPWR 2",
      updatedAt: expect.any(Date) as unknown,
    });
  });

  it("clears a link with null", async () => {
    await call(patchProjectRoute, projectId, { productionUrl: null });
    const row = await findProject();
    expect(row?.productionUrl).toBeNull();
  });

  it("records a status change once and ends a completed project", async () => {
    const completed = await call(patchProjectRoute, projectId, {
      status: "completed",
      reportDriveUrl: "https://example.com/raport",
    });
    expect(completed.status).toBe(200);
    const first = await findProject();
    expect(first?.endedAt).not.toBeNull();
    expect(first?.startedAt).toEqual(new Date(2024, 0, 10));

    await call(patchProjectRoute, projectId, { status: "completed" });
    expect(await history()).toEqual(["active", "completed"]);
    const second = await findProject();
    expect(second?.endedAt).toEqual(first?.endedAt);

    // Reopening keeps the stored end and report, so undoing a mistake
    // loses nothing; an open project just has no end date to show.
    const reopened = await call(patchProjectRoute, projectId, {
      status: "active",
    });
    expect(reopened.body.data).toMatchObject({
      status: "active",
      endedAt: null,
    });
    expect(await findProject()).toMatchObject({
      status: "active",
      reportDriveUrl: "https://example.com/raport",
      endedAt: second?.endedAt,
    });
  });

  it("dates the start when a project without one becomes active", async () => {
    await db
      .update(project)
      .set({ status: "suspended", startedAt: null })
      .where(eq(project.id, projectId));
    await call(patchProjectRoute, projectId, { status: "active" });
    const row = await findProject();
    expect(row?.startedAt).not.toBeNull();
  });

  it("refuses a report unless the project is or becomes completed", async () => {
    const reportDriveUrl = "https://example.com/raport";
    const refused = await call(patchProjectRoute, projectId, {
      reportDriveUrl,
    });
    expect(refused.status).toBe(400);
    await call(patchProjectRoute, projectId, { status: "completed" });
    const accepted = await call(patchProjectRoute, projectId, {
      reportDriveUrl,
    });
    expect(accepted.status).toBe(200);
  });

  it("refreshes both addresses when the slug changes", async () => {
    await call(patchProjectRoute, projectId, { slug: "topwr-2" });
    expect(revalidated.paths).toEqual([
      "/projects",
      "/projects/topwr",
      "/projects/topwr-2",
    ]);
  });

  it("refuses a taken slug, an empty edit and a missing project", async () => {
    await db.insert(project).values({ name: "Inny", slug: "inny" });
    const taken = await call(patchProjectRoute, projectId, { slug: "inny" });
    expect(taken.status).toBe(409);
    const empty = await call(patchProjectRoute, projectId, {});
    expect(empty.status).toBe(400);
    const missing = await call(patchProjectRoute, "missing", { name: "Nowa" });
    expect(missing.status).toBe(404);
    const cleared = await call(patchProjectRoute, projectId, { name: null });
    expect(cleared.status).toBe(400);
  });

  it("lets a leader edit only the project they lead", async () => {
    const [other] = await db
      .insert(project)
      .values({ name: "Inny", slug: "inny" })
      .returning();
    const key = await createTestApiKey(
      await createProjectLeader(projectId),
      "write",
    );
    const own = await call(patchProjectRoute, projectId, { name: "Nasz" }, key);
    expect(own.status).toBe(200);
    const foreign = await call(
      patchProjectRoute,
      other.id,
      { name: "X2" },
      key,
    );
    expect(foreign.status).toBe(403);
    const outsider = await createTestApiKey(
      await createMemberWithoutGrants(),
      "write",
    );
    const denied = await call(
      patchProjectRoute,
      projectId,
      { name: "X2" },
      outsider,
    );
    expect(denied.status).toBe(403);
    expect(await lastAudit()).toMatchObject({
      command: "update_project",
      entityId: projectId,
      outcome: "rejected",
      errorCode: "forbidden",
    });
  });
});

describe("teams", () => {
  let memberId: string;
  let teamRoleId: string;

  beforeEach(async () => {
    await reset();
    memberId = await createTestMember("Ewa Nowak", "active");
    teamRoleId = await namedRoleId("programista");
  });

  async function join(input: Record<string, unknown> = {}) {
    return call(postMembershipRoute, teamId, {
      memberId,
      roleDefinitionId: teamRoleId,
      ...input,
    });
  }

  it("creates and renames a team", async () => {
    const created = await call(postTeamRoute, projectId, { name: " Backend " });
    expect(created.status).toBe(201);
    expect(created.body.data).toMatchObject({ projectId, name: "Backend" });
    const renamed = await call(patchTeamRoute, created.body.data?.id ?? "", {
      name: "API",
    });
    expect(renamed.status).toBe(200);
    expect(renamed.body.data?.name).toBe("API");
    expect(revalidated.paths).toContain("/projects/topwr");

    const repeated = await call(postTeamRoute, projectId, { name: "api" });
    expect(repeated.status).toBe(409);
    const second = await call(postTeamRoute, projectId, { name: "Mobile" });
    const clash = await call(patchTeamRoute, second.body.data?.id ?? "", {
      name: "API",
    });
    expect(clash.status).toBe(409);
    const unchanged = await call(patchTeamRoute, created.body.data?.id ?? "", {
      name: "API",
    });
    expect(unchanged.status).toBe(200);
  });

  it("reports missing projects, teams and memberships", async () => {
    const statuses = await Promise.all([
      call(postTeamRoute, "missing", { name: "Backend" }),
      call(patchTeamRoute, "missing", { name: "Backend" }),
      call(postMembershipRoute, "missing", {
        memberId,
        roleDefinitionId: teamRoleId,
      }),
      call(patchMembershipRoute, "missing", { leftAt: "2026-01-01" }),
      join({ memberId: "missing" }),
      join({ roleDefinitionId: "missing" }),
    ]);
    expect(statuses.map(({ status }) => status)).toEqual([
      404, 404, 404, 404, 404, 404,
    ]);
  });

  it("adds a member, with an optional join date", async () => {
    const { status, body } = await join({ joinedAt: "2025-03-01" });
    expect(status).toBe(201);
    expect(body.data).toMatchObject({
      teamId,
      memberId,
      roleDefinitionId: teamRoleId,
      joinedAt: "2025-03-01",
      leftAt: null,
    });
    expect(revalidated.paths).toContain(`/members/${memberId}`);
    expect(await lastAudit()).toMatchObject({
      command: "add_team_member",
      entityType: "team_membership",
      entityId: body.data?.id,
      outcome: "saved",
    });
  });

  it("refuses the same active role twice but allows another or a return", async () => {
    const first = await join();
    const repeated = await join();
    expect(repeated.status).toBe(409);
    const other = await join({
      roleDefinitionId: await namedRoleId("UI/UX designer"),
    });
    expect(other.status).toBe(201);

    const firstId = first.body.data?.id ?? "";
    const today = String(first.body.data?.joinedAt);
    const left = await call(patchMembershipRoute, firstId, { leftAt: today });
    expect(left.body.data?.leftAt).toBe(today);
    const again = await join();
    expect(again.status).toBe(201);
    // Resuming the old membership would duplicate the new one.
    const resumed = await call(patchMembershipRoute, firstId, { leftAt: null });
    expect(resumed.status).toBe(409);
  });

  it("accepts only team roles", async () => {
    for (const scope of ["section", "project"] as const) {
      const { status } = await join({ roleDefinitionId: await roleId(scope) });
      expect(status).toBe(400);
    }
    const created = await join();
    const changed = await call(
      patchMembershipRoute,
      created.body.data?.id ?? "",
      { roleDefinitionId: await roleId("project") },
    );
    expect(changed.status).toBe(400);
  });

  it("ends an older membership even if its role isn't a team role", async () => {
    const [legacy] = await db
      .insert(teamMember)
      .values({
        teamId,
        memberId,
        roleDefinitionId: await roleId("section"),
        joinedAt: new Date(2024, 0, 1),
      })
      .returning();
    const { status } = await call(patchMembershipRoute, legacy.id, {
      leftAt: "2025-01-01",
    });
    expect(status).toBe(200);
  });

  it("checks dates against the stored ones and keeps omitted fields", async () => {
    const created = await join({ joinedAt: "2025-03-01" });
    const id = created.body.data?.id ?? "";
    const early = await call(patchMembershipRoute, id, {
      leftAt: "2025-02-28",
    });
    expect(early.status).toBe(400);
    const future = await call(patchMembershipRoute, id, {
      leftAt: "2999-01-01",
    });
    expect(future.status).toBe(400);
    expect(future.body).toMatchObject({ issues: [{ path: "leftAt" }] });
    const past = await join({
      joinedAt: "2023-01-01",
      leftAt: "2023-06-30",
    });
    expect(past.body.data).toMatchObject({
      joinedAt: "2023-01-01",
      leftAt: "2023-06-30",
    });
    const leftOnly = await join({ leftAt: "2023-06-30" });
    expect(leftOnly.body).toMatchObject({ issues: [{ path: "joinedAt" }] });
    const fromFuture = await join({ joinedAt: "2999-01-01" });
    expect(fromFuture.body).toMatchObject({ issues: [{ path: "joinedAt" }] });
    const empty = await call(patchMembershipRoute, id, {});
    expect(empty.status).toBe(400);
    const left = await call(patchMembershipRoute, id, { leftAt: "2025-03-01" });
    expect(left.body.data).toMatchObject({
      roleDefinitionId: teamRoleId,
      joinedAt: "2025-03-01",
      leftAt: "2025-03-01",
    });
    const late = await call(patchMembershipRoute, id, {
      joinedAt: "2025-03-02",
    });
    expect(late.status).toBe(400);
  });

  it("lets a leader manage their own teams within the role hierarchy", async () => {
    const [other] = await db
      .insert(project)
      .values({ name: "Inny", slug: "inny" })
      .returning();
    const key = await createTestApiKey(
      await createProjectLeader(other.id),
      "write",
    );
    const own = await call(postTeamRoute, other.id, { name: "Backend" }, key);
    expect(own.status).toBe(201);
    const added = await call(
      postMembershipRoute,
      own.body.data?.id ?? "",
      { memberId, roleDefinitionId: teamRoleId },
      key,
    );
    expect(added.status).toBe(201);
    const equal = await call(
      postMembershipRoute,
      own.body.data?.id ?? "",
      { memberId, roleDefinitionId: await namedRoleId("Project Manager") },
      key,
    );
    expect(equal.status).toBe(403);

    const membership = await join();
    const refused = await Promise.all([
      call(postTeamRoute, projectId, { name: "Backend" }, key),
      call(patchTeamRoute, teamId, { name: "Backend" }, key),
      call(
        postMembershipRoute,
        teamId,
        { memberId, roleDefinitionId: teamRoleId },
        key,
      ),
      call(
        patchMembershipRoute,
        membership.body.data?.id ?? "",
        { leftAt: null },
        key,
      ),
    ]);
    expect(refused.map(({ status }) => status)).toEqual([403, 403, 403, 403]);
  });
});

describe("platform confirmation", () => {
  const TEAM_ROLE = discordRole("topwr-frontend");
  let discord: FakeProvider;
  let memberId: string;
  let accountId: string;
  let input: { memberId: string; roleDefinitionId: string };

  beforeEach(async () => {
    await reset();
    discord = createFakeProvider("discord");
    registerAccessProvider(discord);
    await insertRule(discord.root, {
      subjectType: "member_status",
      statuses: ["active"],
    });
    await insertRule(TEAM_ROLE, { subjectType: "team", subjectId: teamId });
    memberId = await createTestMember("Ewa Nowak", "active");
    accountId = await linkAccount(discord, memberId, "1", [discord.root]);
    input = { memberId, roleDefinitionId: await namedRoleId("programista") };
  });

  afterEach(() => {
    unregisterAccessProvider("discord");
  });

  it("saves nothing until the platform change is approved", async () => {
    const preview = await call(postMembershipRoute, teamId, input);
    expect(preview.status).toBe(428);
    expect(preview.body.platforms).toHaveLength(1);
    expect(await db.query.teamMember.findMany()).toHaveLength(0);
    expect(await lastAudit()).toBeUndefined();

    const saved = await call(postMembershipRoute, teamId, {
      ...input,
      confirmation: approve(preview),
    });
    expect(saved.status).toBe(201);
    expect(await membershipsOf(accountId)).toContain(
      "discord_role:topwr-frontend:member",
    );
    const batch = await db.query.accessOperationBatch.findFirst({
      orderBy: desc(accessOperationBatch.createdAt),
    });
    expect(batch?.origin).toBe("api.team.member.add");
  });

  it("asks before completing a project takes access away", async () => {
    const preview = await call(postMembershipRoute, teamId, input);
    await call(postMembershipRoute, teamId, {
      ...input,
      confirmation: approve(preview),
    });

    const completing = await call(patchProjectRoute, projectId, {
      status: "completed",
    });
    expect(completing.status).toBe(428);
    expect(await history()).toEqual(["active"]);

    const declined = await call(patchProjectRoute, projectId, {
      status: "completed",
      confirmation: { platforms: { discord: { apply: false } } },
    });
    expect(declined.status).toBe(200);
    expect(await history()).toEqual(["active", "completed"]);
    expect(await membershipsOf(accountId)).toContain(
      "discord_role:topwr-frontend:member",
    );
  });
});
