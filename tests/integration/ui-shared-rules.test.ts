import { and, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  addProjectStatusEntry,
  addTeamMember,
  assignProjectMemberToTeam,
  createProject,
  createTeam,
  deleteProjectStatusEntry,
  removeTeamMember,
  updateProject,
  updateTeamMemberDetails,
} from "@/actions/projects";
import { assignRole, endRoleAssignment } from "@/actions/roles";
import { db } from "@/db";
import { project, projectStatus, team, teamMember } from "@/db/schema/projects";
import { roleAssignment, roleDefinition } from "@/db/schema/roles";
import { toFormDate } from "@/lib/form-dates";
import { projectEndDate } from "@/lib/project-dates";
import { membershipVersion } from "@/lib/projects/membership-version";
import { PROJECT_SLUG_TAKEN_MESSAGE } from "@/lib/projects/messages";
import { roleRowsVersion } from "@/lib/roles/assignment-version";
import { STALE_FORM_MESSAGE, STALE_ROLES_MESSAGE } from "@/lib/roles/messages";

import { createTestMember } from "./access-helpers";
import {
  createProjectLeader,
  getAdminMemberId,
  resetMembersAndSections,
} from "./helpers";

const session = vi.hoisted(() => ({ memberId: "" }));
vi.mock("@/lib/current-member", () => ({
  getCurrentMember: vi.fn(() => ({ id: session.memberId })),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({
  redirect: (path: string) => {
    throw new Error(`NEXT_REDIRECT ${path}`);
  },
}));

let sections: Record<string, string>;
let projectId: string;
let teamId: string;
let janId: string;

async function roleId(scope: "section" | "project_team") {
  const role = await db.query.roleDefinition.findFirst({
    where: eq(roleDefinition.scope, scope),
  });
  return role?.id ?? "";
}

async function findProject() {
  return db.query.project.findFirst({ where: eq(project.id, projectId) });
}

function ignoreRedirect(error: unknown) {
  // A successful save redirects, which the test sees as a throw.
  if (!String(error).includes("NEXT_REDIRECT")) {
    throw error;
  }
}

function projectForm(row?: typeof project.$inferSelect) {
  return {
    name: row?.name ?? "",
    slug: row?.slug ?? "",
    status: "active" as const,
    visibility: "internal" as const,
    startedAt: "2024-01-01",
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

/** The rules the API enforces hold in the app's own forms as well. */
describe("shared rules in server actions", () => {
  beforeEach(async () => {
    sections = await resetMembersAndSections(["Backend"]);
    await db.delete(project);
    const [created] = await db
      .insert(project)
      .values({ name: "ToPWR", slug: "topwr", startedAt: new Date(2024, 0, 1) })
      .returning();
    projectId = created.id;
    const [teamRow] = await db
      .insert(team)
      .values({ projectId, name: "Frontend" })
      .returning();
    teamId = teamRow.id;
    janId = await createTestMember("Jan Kowalski", "active");
    session.memberId = await getAdminMemberId();
  });

  it("refuses the same active role twice and ending an ended role", async () => {
    const draft = {
      roleDefinitionId: await roleId("section"),
      sectionId: sections.Backend,
    };
    await assignRole(janId, draft);
    await expect(assignRole(janId, draft)).rejects.toThrow(
      "Ta osoba ma już tę rolę.",
    );
    const assignment = await db.query.roleAssignment.findFirst({
      where: eq(roleAssignment.memberId, janId),
    });
    await endRoleAssignment(assignment?.id ?? "");
    await expect(endRoleAssignment(assignment?.id ?? "")).rejects.toThrow(
      "Ta rola jest już zakończona.",
    );
  });

  it("lets a project leader end a project role in their project", async () => {
    // Without permissions, so below the leader's own role.
    await db
      .delete(roleDefinition)
      .where(eq(roleDefinition.name, "Test: mentor"));
    const [mentor] = await db
      .insert(roleDefinition)
      .values({ scope: "project", name: "Test: mentor" })
      .returning();
    const [assignment] = await db
      .insert(roleAssignment)
      .values({ memberId: janId, roleDefinitionId: mentor.id, projectId })
      .returning();
    session.memberId = await createProjectLeader(projectId);
    await endRoleAssignment(assignment.id);
    const ended = await db.query.roleAssignment.findFirst({
      where: eq(roleAssignment.id, assignment.id),
    });
    expect(ended?.endedAt).not.toBeNull();
    // Other files share the database and list these definitions.
    await db.delete(roleAssignment).where(eq(roleAssignment.id, assignment.id));
    await db.delete(roleDefinition).where(eq(roleDefinition.id, mentor.id));
  });

  it("refuses repeated team memberships and team names on every path", async () => {
    const teamRole = await roleId("project_team");
    await addTeamMember(teamId, janId, teamRole);
    await expect(addTeamMember(teamId, janId, teamRole)).rejects.toThrow(
      "Ta osoba ma już tę rolę w tym zespole.",
    );
    await expect(createTeam(projectId, { name: "Frontend" })).rejects.toThrow(
      "Zespół o tej nazwie już istnieje w tym projekcie.",
    );
    await expect(
      assignProjectMemberToTeam({
        projectId,
        memberId: janId,
        teamId: "new",
        newTeamName: "Frontend",
        roleDefinitionId: teamRole,
      }),
    ).rejects.toThrow("Zespół o tej nazwie już istnieje w tym projekcie.");
    const teams = await db.query.team.findMany({
      where: and(eq(team.projectId, projectId), eq(team.name, "Frontend")),
    });
    expect(teams).toHaveLength(1);
  });

  it("doesn't bring back a membership ended while its row was open", async () => {
    const teamRole = await roleId("project_team");
    const [shown] = await db
      .insert(teamMember)
      .values({ teamId, memberId: janId, roleDefinitionId: teamRole })
      .returning();
    await removeTeamMember(shown.id);
    const form = {
      roleDefinitionId: teamRole,
      joinedAt: toFormDate(shown.joinedAt),
      leftAt: "",
    };
    await expect(
      updateTeamMemberDetails(shown.id, {
        ...form,
        loadedVersion: membershipVersion(shown),
      }),
    ).rejects.toThrow(STALE_FORM_MESSAGE);
    await expect(removeTeamMember(shown.id)).rejects.toThrow(
      "To członkostwo w zespole jest już zakończone.",
    );

    const ended = await db.query.teamMember.findFirst({
      where: eq(teamMember.id, shown.id),
    });
    expect(ended?.leftAt).not.toBeNull();
    // A row that shows the ended membership may still resume it.
    await updateTeamMemberDetails(shown.id, {
      ...form,
      loadedVersion: ended === undefined ? "" : membershipVersion(ended),
    });
  });

  it("ends and reopens a project the same way as the API", async () => {
    await addProjectStatusEntry(projectId, "completed");
    const completed = await findProject();
    expect(completed?.endedAt).not.toBeNull();
    await addProjectStatusEntry(projectId, "active");
    const reopened = await findProject();
    expect(reopened?.status).toBe("active");
    expect(reopened === undefined ? null : projectEndDate(reopened)).toBeNull();
  });

  it("undoes a mistaken status entry without losing the end or the report", async () => {
    const endedAt = new Date(2024, 5, 1);
    await db
      .update(project)
      .set({
        status: "completed",
        endedAt,
        reportDriveUrl: "https://example.com/raport",
      })
      .where(eq(project.id, projectId));
    // Like migrated history: the entry is dated when the project was created.
    await db.insert(projectStatus).values({
      projectId,
      status: "completed",
      createdAt: new Date(2022, 0, 10),
    });
    await addProjectStatusEntry(projectId, "suspended");
    const mistake = await db.query.projectStatus.findFirst({
      where: and(
        eq(projectStatus.projectId, projectId),
        eq(projectStatus.status, "suspended"),
      ),
    });
    await deleteProjectStatusEntry(mistake?.id ?? "");
    expect(await findProject()).toMatchObject({
      status: "completed",
      endedAt,
      reportDriveUrl: "https://example.com/raport",
    });
  });

  it("keeps the report when the form saves a project that isn't completed", async () => {
    await db
      .update(project)
      .set({
        status: "suspended",
        reportDriveUrl: "https://example.com/raport",
      })
      .where(eq(project.id, projectId));
    const row = await findProject();
    await updateProject(projectId, {
      ...projectForm(row),
      status: "suspended",
    }).catch(ignoreRedirect);
    const saved = await findProject();
    expect(saved?.reportDriveUrl).toBe("https://example.com/raport");
  });

  it("refuses a project form opened before its roles changed", async () => {
    const row = await findProject();
    await expect(
      updateProject(projectId, {
        ...projectForm(row),
        projectRolesVersion: "outdated",
      }),
    ).rejects.toThrow(STALE_ROLES_MESSAGE);
  });

  it("refuses a completed project that starts after it ended, on the form too", async () => {
    await db
      .update(project)
      .set({ status: "completed", endedAt: new Date(2024, 5, 1) })
      .where(eq(project.id, projectId));
    const row = await findProject();
    await expect(
      updateProject(projectId, {
        ...projectForm(row),
        status: "completed",
        startedAt: "2025-01-01",
      }),
    ).rejects.toThrow("Data rozpoczęcia nie może być późniejsza");
  });

  it("dates a project created as completed", async () => {
    await createProject({
      ...projectForm(),
      name: "Archiwum",
      slug: "archiwum",
      status: "completed",
      startedAt: "2020-01-01",
      endedAt: "2021-06-30",
    }).catch(ignoreRedirect);
    const created = await db.query.project.findFirst({
      where: eq(project.slug, "archiwum"),
    });
    expect(created?.endedAt).toEqual(new Date(2021, 5, 30));
  });

  it("leaves the end of an old completed project open when none is given", async () => {
    await createProject({
      ...projectForm(),
      name: "Bez końca",
      slug: "bez-konca",
      status: "completed",
      startedAt: "2020-01-01",
    }).catch(ignoreRedirect);
    const created = await db.query.project.findFirst({
      where: eq(project.slug, "bez-konca"),
    });
    expect(created?.endedAt).toBeNull();
  });

  it("names a taken slug when creating and when renaming", async () => {
    await expect(
      createProject({ ...projectForm(), name: "Kopia", slug: "topwr" }),
    ).rejects.toThrow(PROJECT_SLUG_TAKEN_MESSAGE);
    await db.insert(project).values({ name: "Inny", slug: "inny" });
    await expect(
      updateProject(projectId, {
        ...projectForm(await findProject()),
        slug: "inny",
      }),
    ).rejects.toThrow(PROJECT_SLUG_TAKEN_MESSAGE);
  });

  it("records an old project given only its end date", async () => {
    await createProject({
      ...projectForm(),
      name: "Tylko koniec",
      slug: "tylko-koniec",
      status: "completed",
      startedAt: "",
      endedAt: "2022-06-01",
    }).catch(ignoreRedirect);
    const created = await db.query.project.findFirst({
      where: eq(project.slug, "tylko-koniec"),
    });
    expect(created).toMatchObject({
      startedAt: null,
      endedAt: new Date(2022, 5, 1),
    });
  });

  it("refuses a project form opened before the project changed elsewhere", async () => {
    const opened = await findProject();
    await db
      .update(project)
      .set({ status: "completed", updatedAt: new Date(Date.now() + 1000) })
      .where(eq(project.id, projectId));
    await expect(
      updateProject(projectId, {
        ...projectForm(opened),
        loadedUpdatedAt: opened?.updatedAt.toISOString(),
      }),
    ).rejects.toThrow(STALE_FORM_MESSAGE);
  });

  it("keeps the date order when completing through the status history", async () => {
    await db
      .update(project)
      .set({ startedAt: new Date(2090, 0, 1) })
      .where(eq(project.id, projectId));
    await expect(addProjectStatusEntry(projectId, "completed")).rejects.toThrow(
      "Data rozpoczęcia nie może być późniejsza",
    );
    const unchanged = await findProject();
    expect(unchanged?.status).toBe("active");
  });

  it("saves the project form with the version its page computes", async () => {
    const stored = await db.query.roleAssignment.findMany({
      where: eq(roleAssignment.projectId, projectId),
      with: { roleDefinition: true },
    });
    const row = await findProject();
    await updateProject(projectId, {
      ...projectForm(row),
      projectRolesVersion: roleRowsVersion(
        stored.filter(
          (assignment) => assignment.roleDefinition.scope === "project",
        ),
      ),
    }).catch(ignoreRedirect);
    const saved = await findProject();
    expect(saved?.name).toBe(row?.name);
  });

  it("keeps project role IDs when the project form is saved", async () => {
    const projectRole = await db.query.roleDefinition.findFirst({
      where: eq(roleDefinition.scope, "project"),
    });
    const [assignment] = await db
      .insert(roleAssignment)
      .values({
        memberId: janId,
        roleDefinitionId: projectRole?.id ?? "",
        projectId,
        startedAt: new Date(2024, 0, 1),
      })
      .returning();
    const row = await findProject();
    await updateProject(projectId, {
      name: row?.name ?? "",
      slug: row?.slug ?? "",
      status: "active",
      visibility: "internal",
      startedAt: "2024-01-01",
      productionUrl: "",
      driveFolderUrl: "",
      projectCardDriveUrl: "",
      reportDriveUrl: "",
      leaderboardLimit: 5,
      leaderboardIncludeExternal: true,
      leaderboardIncludeBots: false,
      repositoryIds: [],
      projectRoles: [
        {
          memberId: janId,
          roleDefinitionId: assignment.roleDefinitionId,
          startedAt: "2024-02-01",
          endedAt: "",
        },
      ],
    }).catch((error: unknown) => {
      // A successful save redirects, which the test sees as a throw.
      if (!String(error).includes("NEXT_REDIRECT")) {
        throw error;
      }
    });
    const rows = await db.query.roleAssignment.findMany({
      where: eq(roleAssignment.projectId, projectId),
    });
    expect(rows.map(({ id, startedAt }) => [id, startedAt])).toEqual([
      [assignment.id, new Date(2024, 1, 1)],
    ]);
  });
});
