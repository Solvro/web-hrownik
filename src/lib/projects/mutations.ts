import { and, eq, inArray, isNull } from "drizzle-orm";

import type { DatabaseExecutor, Transaction } from "@/db";
import { projectRepository } from "@/db/schema/github";
import { project, projectStatus, team, teamMember } from "@/db/schema/projects";
import { roleAssignment, roleDefinition } from "@/db/schema/roles";
import { deleteRulesForSubject } from "@/lib/access/state";
import { parseFormDate } from "@/lib/members/role-assignments";
import type { ProjectFormValues } from "@/lib/schemas/projects";
import { emptyToNull } from "@/lib/utils";

/*
 * Database-only project/team mutations. Each takes the caller's
 * transaction, so actions can preview their platform access changes (in a
 * rolled-back transaction) and commit them together.
 */

export type ProjectStatusValue = "active" | "completed" | "suspended";

/**
 * Members whose expected access can depend on the project: active members
 * of its teams and holders of active project roles.
 */
export async function projectMemberIds(
  executor: DatabaseExecutor,
  projectId: string,
): Promise<string[]> {
  const [teamMembers, roleHolders] = await Promise.all([
    executor
      .selectDistinct({ memberId: teamMember.memberId })
      .from(teamMember)
      .innerJoin(team, eq(teamMember.teamId, team.id))
      .where(and(eq(team.projectId, projectId), isNull(teamMember.leftAt))),
    executor
      .selectDistinct({ memberId: roleAssignment.memberId })
      .from(roleAssignment)
      .where(
        and(
          eq(roleAssignment.projectId, projectId),
          isNull(roleAssignment.endedAt),
        ),
      ),
  ]);
  return [
    ...new Set(
      [...teamMembers, ...roleHolders].map(({ memberId }) => memberId),
    ),
  ];
}

export async function insertTeamMember(
  tx: Transaction,
  values: { teamId: string; memberId: string; roleDefinitionId: string },
): Promise<void> {
  await tx.insert(teamMember).values(values);
}

/**
 * Adds a project member to an existing team of the project, or to a new
 * team created on the way. Returns the team.
 */
export async function assignMemberToTeam(
  tx: Transaction,
  values: {
    projectId: string;
    memberId: string;
    teamId: string;
    newTeamName?: string;
    roleDefinitionId: string;
  },
): Promise<typeof team.$inferSelect> {
  let teamRow: typeof team.$inferSelect | undefined;
  if (values.teamId === "new") {
    const name = values.newTeamName?.trim() ?? "";
    if (name === "") {
      throw new Error("Podaj nazwę nowego zespołu.");
    }
    [teamRow] = await tx
      .insert(team)
      .values({ projectId: values.projectId, name })
      .returning();
  } else {
    teamRow = await tx.query.team.findFirst({
      where: eq(team.id, values.teamId),
    });
  }
  if (teamRow?.projectId !== values.projectId) {
    throw new Error("Nie znaleziono zespołu w tym projekcie.");
  }
  await insertTeamMember(tx, {
    teamId: teamRow.id,
    memberId: values.memberId,
    roleDefinitionId: values.roleDefinitionId,
  });
  return teamRow;
}

export async function updateTeamMemberRow(
  tx: Transaction,
  teamMemberId: string,
  values: { roleDefinitionId: string; joinedAt: Date; leftAt: Date | null },
): Promise<void> {
  await tx
    .update(teamMember)
    .set(values)
    .where(eq(teamMember.id, teamMemberId));
}

export async function leaveTeam(
  tx: Transaction,
  teamMemberId: string,
): Promise<void> {
  await tx
    .update(teamMember)
    .set({ leftAt: new Date() })
    .where(eq(teamMember.id, teamMemberId));
}

/** Deletes the team together with its access rules. */
export async function deleteTeamRecord(
  tx: Transaction,
  teamId: string,
): Promise<void> {
  await deleteRulesForSubject(tx, "team", teamId);
  await tx.delete(team).where(eq(team.id, teamId));
}

/** Deletes the project (teams cascade) and the access rules of both. */
export async function deleteProjectRecord(
  tx: Transaction,
  projectId: string,
): Promise<void> {
  const teams = await tx
    .select({ id: team.id })
    .from(team)
    .where(eq(team.projectId, projectId));
  for (const { id } of teams) {
    await deleteRulesForSubject(tx, "team", id);
  }
  await deleteRulesForSubject(tx, "project", projectId);
  await tx.delete(project).where(eq(project.id, projectId));
}

/** Appends a status history entry and makes it the project's status. */
export async function addProjectStatus(
  tx: Transaction,
  projectId: string,
  status: ProjectStatusValue,
): Promise<void> {
  await tx.insert(projectStatus).values({ projectId, status });
  const existing = await tx.query.project.findFirst({
    where: eq(project.id, projectId),
    columns: { startedAt: true },
  });
  const now = new Date();
  await tx
    .update(project)
    .set({
      status,
      updatedAt: now,
      ...(status === "completed" && { endedAt: now }),
      ...(status === "active" &&
        existing?.startedAt === null && {
          startedAt: now,
        }),
    })
    .where(eq(project.id, projectId));
}

/** Removes a history entry; the latest remaining one becomes the status. */
export async function deleteProjectStatusRecord(
  tx: Transaction,
  statusEntryId: string,
): Promise<void> {
  const entry = await tx.query.projectStatus.findFirst({
    where: eq(projectStatus.id, statusEntryId),
  });
  if (entry === undefined) {
    throw new Error("Nie znaleziono wpisu statusu.");
  }
  const statuses = await tx.query.projectStatus.findMany({
    where: eq(projectStatus.projectId, entry.projectId),
    orderBy: (row, { desc }) => desc(row.createdAt),
  });
  if (statuses.length <= 1) {
    throw new Error("Nie można usunąć ostatniego wpisu statusu.");
  }

  await tx.delete(projectStatus).where(eq(projectStatus.id, statusEntryId));

  const latestStatus = statuses.find((row) => row.id !== statusEntryId)?.status;
  if (latestStatus !== undefined) {
    await tx
      .update(project)
      .set({ status: latestStatus, updatedAt: new Date() })
      .where(eq(project.id, entry.projectId));
  }
}

/** Repositories to unlink and link, resolved on GitHub before saving. */
export interface ProjectRepositoryChange {
  removedIds: string[];
  added: { fullName: string; id: number }[];
}

/**
 * Saves the project form: fields, status history, project roles and
 * (optionally) linked repositories. Returns how many repositories were
 * newly linked.
 */
export async function updateProjectRecord(
  tx: Transaction,
  projectId: string,
  values: ProjectFormValues,
  repositories: ProjectRepositoryChange | null,
): Promise<number> {
  const existing = await tx.query.project.findFirst({
    where: eq(project.id, projectId),
  });
  const startsWithStatusChange =
    existing?.startedAt === null &&
    existing.status !== "active" &&
    values.status === "active";

  await tx
    .update(project)
    .set({
      name: values.name,
      slug: values.slug,
      status: values.status,
      visibility: values.visibility,
      productionUrl: emptyToNull(values.productionUrl),
      driveFolderUrl: emptyToNull(values.driveFolderUrl),
      projectCardDriveUrl: emptyToNull(values.projectCardDriveUrl),
      reportDriveUrl:
        values.status === "completed"
          ? emptyToNull(values.reportDriveUrl)
          : null,
      startedAt:
        parseFormDate(values.startedAt) ??
        (startsWithStatusChange ? new Date() : undefined),
      leaderboardLimit: values.leaderboardLimit,
      leaderboardIncludeExternal: values.leaderboardIncludeExternal,
      leaderboardIncludeBots: values.leaderboardIncludeBots,
      updatedAt: new Date(),
    })
    .where(eq(project.id, projectId));

  if (existing !== undefined && existing.status !== values.status) {
    await tx.insert(projectStatus).values({ projectId, status: values.status });
  }

  await tx
    .delete(roleAssignment)
    .where(eq(roleAssignment.projectId, projectId));
  if (values.projectRoles.length > 0) {
    const definitions = await tx.query.roleDefinition.findMany({
      where: inArray(
        roleDefinition.id,
        values.projectRoles.map((role) => role.roleDefinitionId),
      ),
    });
    const definitionById = new Map(definitions.map((role) => [role.id, role]));
    await tx.insert(roleAssignment).values(
      values.projectRoles.map((role) => {
        const definition = definitionById.get(role.roleDefinitionId);
        if (definition?.scope !== "project") {
          throw new Error("Wybrana rola nie jest rolą całego projektu.");
        }
        return {
          memberId: role.memberId,
          roleDefinitionId: role.roleDefinitionId,
          boardTermId: null,
          sectionId: null,
          projectId,
          startedAt: parseFormDate(role.startedAt) ?? new Date(),
          endedAt: parseFormDate(role.endedAt),
        };
      }),
    );
  }

  if (repositories === null) {
    return 0;
  }
  if (repositories.removedIds.length > 0) {
    await tx
      .delete(projectRepository)
      .where(
        and(
          eq(projectRepository.projectId, projectId),
          inArray(projectRepository.id, repositories.removedIds),
        ),
      );
  }
  if (repositories.added.length === 0) {
    return 0;
  }
  const inserted = await tx
    .insert(projectRepository)
    .values(
      repositories.added.map((repo) => ({
        projectId,
        githubRepoFullName: repo.fullName,
        githubRepoId: String(repo.id),
      })),
    )
    .returning();
  return inserted.length;
}

/** Members a project form save can change: current ones and newly named role holders. */
export async function projectFormMemberIds(
  executor: DatabaseExecutor,
  projectId: string,
  values: Pick<ProjectFormValues, "projectRoles">,
): Promise<string[]> {
  return [
    ...new Set([
      ...(await projectMemberIds(executor, projectId)),
      ...values.projectRoles.map((role) => role.memberId),
    ]),
  ];
}
