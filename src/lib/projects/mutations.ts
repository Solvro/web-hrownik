import { and, eq, inArray, isNull, sql } from "drizzle-orm";

import type { DatabaseExecutor, Transaction } from "@/db";
import { projectRepository } from "@/db/schema/github";
import {
  project,
  projectClosing,
  projectStatus,
  team,
  teamMember,
} from "@/db/schema/projects";
import { roleAssignment, roleDefinition } from "@/db/schema/roles";
import { deleteRulesForSubject } from "@/lib/access/state";
import { PROJECT_BUDGET_BLOCKS_DELETE } from "@/lib/budgets/messages";
import { countProjectBudgetCommitments } from "@/lib/budgets/queries";
import {
  parseFormDate,
  toFormDate,
  toOptionalFormDate,
} from "@/lib/form-dates";
import type { GithubProjectLink } from "@/lib/integrations/github-projects";
import { OperationError } from "@/lib/operation-error";
import {
  PROJECT_SLUG_TAKEN_MESSAGE,
  SUBMITTED_REPORT_LOCKED_MESSAGE,
  TEAM_NAME_TAKEN_MESSAGE,
} from "@/lib/projects/messages";
import { syncRoleAssignments } from "@/lib/roles/assignment-rows";
import { roleRowsVersion } from "@/lib/roles/assignment-version";
import { STALE_FORM_MESSAGE, STALE_ROLES_MESSAGE } from "@/lib/roles/messages";
import type {
  ProjectDetailsValues,
  ProjectFormValues,
} from "@/lib/schemas/projects";
import { emptyToNull } from "@/lib/utils";

/*
 * Database-only project/team mutations. Each takes the caller's
 * transaction, so actions can preview their platform access changes (in a
 * rolled-back transaction) and commit them together.
 */

export type ProjectStatusValue = "active" | "completed" | "suspended";
export type ProjectRow = typeof project.$inferSelect;
export type TeamRow = typeof team.$inferSelect;
export type TeamMemberRow = typeof teamMember.$inferSelect;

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

/** The database doesn't stop the same active membership from existing twice. */
async function assertNotYetInTeam(
  tx: Transaction,
  values: { teamId: string; memberId: string; roleDefinitionId: string },
): Promise<void> {
  const existing = await tx.query.teamMember.findFirst({
    where: and(
      eq(teamMember.teamId, values.teamId),
      eq(teamMember.memberId, values.memberId),
      eq(teamMember.roleDefinitionId, values.roleDefinitionId),
      isNull(teamMember.leftAt),
    ),
    columns: { id: true },
  });
  if (existing !== undefined) {
    throw new OperationError(
      "conflict",
      "Ta osoba ma już tę rolę w tym zespole.",
    );
  }
}

export async function insertTeamMember(
  tx: Transaction,
  values: {
    teamId: string;
    memberId: string;
    roleDefinitionId: string;
    joinedAt?: Date;
    leftAt?: Date | null;
  },
): Promise<TeamMemberRow> {
  const { joinedAt, leftAt } = values;
  if (
    joinedAt !== undefined &&
    leftAt != null &&
    toFormDate(leftAt) < toFormDate(joinedAt)
  ) {
    throw new OperationError(
      "invalid",
      "Data zakończenia nie może być wcześniejsza niż data dołączenia.",
      "leftAt",
    );
  }
  // A finished membership is history and may repeat an active one.
  if (leftAt == null) {
    await assertNotYetInTeam(tx, values);
  }
  const [created] = await tx.insert(teamMember).values(values).returning();
  return created;
}

/** Teams have no unique name in the database, so a repeated call is caught here. */
export async function assertTeamNameFree(
  tx: Transaction,
  projectId: string,
  name: string,
) {
  const existing = await tx.query.team.findFirst({
    where: and(
      eq(team.projectId, projectId),
      sql`lower(${team.name}) = lower(${name})`,
    ),
    columns: { id: true },
  });
  if (existing !== undefined) {
    throw new OperationError("conflict", TEAM_NAME_TAKEN_MESSAGE);
  }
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
): Promise<TeamRow> {
  let teamRow: TeamRow | undefined;
  if (values.teamId === "new") {
    const name = values.newTeamName?.trim() ?? "";
    if (name === "") {
      throw new OperationError("invalid", "Podaj nazwę nowego zespołu.");
    }
    await assertTeamNameFree(tx, values.projectId, name);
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
    throw new OperationError(
      "not_found",
      "Nie znaleziono zespołu w tym projekcie.",
    );
  }
  await insertTeamMember(tx, {
    teamId: teamRow.id,
    memberId: values.memberId,
    roleDefinitionId: values.roleDefinitionId,
  });
  return teamRow;
}

/**
 * Changes only the given fields. Duplicates are checked only when the edit could
 * create one, so older rows can still be corrected or ended.
 */
export async function updateTeamMemberRow(
  tx: Transaction,
  teamMemberId: string,
  values: { roleDefinitionId?: string; joinedAt?: Date; leftAt?: Date | null },
): Promise<TeamMemberRow> {
  const existing = await tx.query.teamMember.findFirst({
    where: eq(teamMember.id, teamMemberId),
  });
  if (existing === undefined) {
    throw new OperationError(
      "not_found",
      "Nie znaleziono członkostwa w zespole.",
    );
  }
  const next = {
    ...existing,
    roleDefinitionId: values.roleDefinitionId ?? existing.roleDefinitionId,
    joinedAt: values.joinedAt ?? existing.joinedAt,
    leftAt: values.leftAt === undefined ? existing.leftAt : values.leftAt,
  };
  // Calendar days: someone may join and leave on the same day.
  const leftOn = toOptionalFormDate(next.leftAt);
  const joinedOn = toOptionalFormDate(next.joinedAt);
  if (leftOn !== null && joinedOn !== null && leftOn < joinedOn) {
    throw new OperationError(
      "invalid",
      "Data zakończenia nie może być wcześniejsza niż data dołączenia.",
      "leftAt",
    );
  }
  const roleChanged = next.roleDefinitionId !== existing.roleDefinitionId;
  if (next.leftAt === null && (roleChanged || existing.leftAt !== null)) {
    await assertNotYetInTeam(tx, next);
  }
  const [updated] = await tx
    .update(teamMember)
    .set({
      roleDefinitionId: next.roleDefinitionId,
      joinedAt: next.joinedAt,
      leftAt: next.leftAt,
    })
    .where(eq(teamMember.id, teamMemberId))
    .returning();
  return updated;
}

export async function leaveTeam(
  tx: Transaction,
  teamMemberId: string,
): Promise<void> {
  const left = await tx
    .update(teamMember)
    .set({ leftAt: new Date() })
    .where(and(eq(teamMember.id, teamMemberId), isNull(teamMember.leftAt)))
    .returning({ id: teamMember.id });
  if (left.length === 0) {
    throw new OperationError(
      "conflict",
      "To członkostwo w zespole jest już zakończone.",
    );
  }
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
  // Entries past the plan are the club's money: the budget goes only while
  // everything in it is still just planned or rejected.
  if ((await countProjectBudgetCommitments(projectId, tx)) > 0) {
    throw new OperationError("conflict", PROJECT_BUDGET_BLOCKS_DELETE);
  }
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

/**
 * What a status change implies, the same on every path: completing sets the
 * end date and becoming active dates a project that never started. Nothing is
 * cleared, so undoing a mistaken change loses nothing; the end date only
 * counts (and is shown) while the project is completed.
 */
export function statusChangeFields(
  before: Pick<ProjectRow, "status" | "startedAt">,
  status: ProjectStatusValue,
  now = new Date(),
): Partial<typeof project.$inferInsert> {
  if (status === before.status) {
    return {};
  }
  return {
    ...(status === "completed" && { endedAt: now }),
    ...(status === "active" && before.startedAt === null && { startedAt: now }),
  };
}

/** Starts the closing procedure unless the project already has one. */
export async function startClosing(
  tx: Transaction,
  projectId: string,
): Promise<void> {
  await tx.insert(projectClosing).values({ projectId }).onConflictDoNothing();
}

/**
 * Completing a project starts the closing procedure, on every path. Completing
 * again continues an unfinished one, and starts over after an accepted report.
 */
async function startClosingRound(
  tx: Transaction,
  projectId: string,
): Promise<void> {
  await tx
    .insert(projectClosing)
    .values({ projectId })
    .onConflictDoUpdate({
      target: projectClosing.projectId,
      setWhere: eq(projectClosing.review, "accepted"),
      set: {
        startedAt: new Date(),
        documentCreatedAt: null,
        documentCreatedById: null,
        reportFilledAt: null,
        reportFilledById: null,
        submittedAt: null,
        submittedById: null,
        review: null,
        reviewedAt: null,
        reviewedById: null,
        reviewComment: null,
        githubIssueUrl: null,
        githubIssueClaimedAt: null,
        githubIssueClosedAt: null,
        githubNotice: null,
      },
    });
}

/** Once the board has the report, only the board may swap or remove it. */
async function assertReportLinkEditable(
  tx: Transaction,
  projectId: string,
): Promise<void> {
  const closing = await tx.query.projectClosing.findFirst({
    where: eq(projectClosing.projectId, projectId),
    columns: { submittedAt: true, review: true },
  });
  if (closing?.submittedAt != null && closing.review !== "returned") {
    throw new OperationError(
      "forbidden",
      SUBMITTED_REPORT_LOCKED_MESSAGE,
      "reportDriveUrl",
    );
  }
}

/** Appends a status history entry and makes it the project's status. */
export async function addProjectStatus(
  tx: Transaction,
  projectId: string,
  status: ProjectStatusValue,
): Promise<void> {
  await tx.insert(projectStatus).values({ projectId, status });
  const existing = await requireProject(tx, projectId);
  const [updated] = await tx
    .update(project)
    .set({
      status,
      updatedAt: new Date(),
      ...statusChangeFields(existing, status),
    })
    .where(eq(project.id, projectId))
    .returning();
  assertProjectDatesOrdered(updated);
  if (status === "completed" && existing.status !== "completed") {
    await startClosingRound(tx, projectId);
  }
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
    throw new OperationError("not_found", "Nie znaleziono wpisu statusu.");
  }
  const statuses = await tx.query.projectStatus.findMany({
    where: eq(projectStatus.projectId, entry.projectId),
    orderBy: (row, { desc }) => desc(row.createdAt),
  });
  if (statuses.length <= 1) {
    throw new OperationError(
      "conflict",
      "Nie można usunąć ostatniego wpisu statusu.",
    );
  }

  await tx.delete(projectStatus).where(eq(projectStatus.id, statusEntryId));

  const latestStatus = statuses.find((row) => row.id !== statusEntryId)?.status;
  if (latestStatus !== undefined) {
    const [updated] = await tx
      .update(project)
      .set({ status: latestStatus, updatedAt: new Date() })
      .where(eq(project.id, entry.projectId))
      .returning();
    assertProjectDatesOrdered(updated);
  }
}

/** Repositories to unlink and link, resolved on GitHub before saving. */
export interface ProjectRepositoryChange {
  removedIds: string[];
  added: { fullName: string; id: number }[];
}

/** undefined = unchanged, null = disconnected. */
export type GithubProjectChange = GithubProjectLink | null | undefined;

function githubProjectColumns(link: GithubProjectChange) {
  if (link === undefined) {
    return {};
  }
  return {
    githubProjectNodeId: link?.nodeId ?? null,
    githubProjectNumber: link?.number ?? null,
    githubProjectTitle: link?.title ?? null,
    githubProjectUrl: link?.url ?? null,
  };
}

/** Creates the project with its first status entry and linked repositories. */
export async function insertProjectRecord(
  tx: Transaction,
  values: ProjectDetailsValues,
  repositories: ProjectRepositoryChange["added"],
  githubProject?: GithubProjectChange,
): Promise<ProjectRow> {
  await assertSlugFree(tx, values.slug);
  const [created] = await tx
    .insert(project)
    .values({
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
      // An old project entered with only its end has no known start.
      startedAt:
        parseFormDate(values.startedAt) ??
        (values.status === "completed" && (values.endedAt ?? "") !== ""
          ? null
          : new Date()),
      // Only a completed project has an end; it may be unknown for old ones.
      endedAt:
        values.status === "completed" ? parseFormDate(values.endedAt) : null,
      leaderboardLimit: values.leaderboardLimit,
      leaderboardIncludeExternal: values.leaderboardIncludeExternal,
      leaderboardIncludeBots: values.leaderboardIncludeBots,
      ...githubProjectColumns(githubProject),
    })
    .returning();
  assertProjectDatesOrdered(created);
  await tx
    .insert(projectStatus)
    .values({ projectId: created.id, status: values.status });
  await linkRepositories(tx, created.id, repositories);
  return created;
}

async function linkRepositories(
  tx: Transaction,
  projectId: string,
  repositories: ProjectRepositoryChange["added"],
): Promise<void> {
  if (repositories.length === 0) {
    return;
  }
  await tx.insert(projectRepository).values(
    repositories.map((repo) => ({
      projectId,
      githubRepoFullName: repo.fullName,
      githubRepoId: String(repo.id),
    })),
  );
}

/** undefined = unchanged (drizzle skips it), blank = cleared. */
function optionalColumn(value: string | undefined): string | null | undefined {
  return value === undefined ? undefined : emptyToNull(value);
}

/** Writes the given fields and adds a history entry when the status changes. */
async function saveProjectFields(
  tx: Transaction,
  existing: ProjectRow,
  values: Partial<ProjectDetailsValues>,
  overrides: Partial<typeof project.$inferInsert>,
  isBoard: boolean,
): Promise<ProjectRow> {
  const implied =
    values.status === undefined
      ? {}
      : statusChangeFields(existing, values.status);
  if (values.slug !== undefined && values.slug !== existing.slug) {
    await assertSlugFree(tx, values.slug);
  }
  const [updated] = await tx
    .update(project)
    .set({
      ...implied,
      name: values.name,
      slug: values.slug,
      status: values.status,
      visibility: values.visibility,
      productionUrl: optionalColumn(values.productionUrl),
      driveFolderUrl: optionalColumn(values.driveFolderUrl),
      projectCardDriveUrl: optionalColumn(values.projectCardDriveUrl),
      reportDriveUrl: optionalColumn(values.reportDriveUrl),
      startedAt: parseFormDate(values.startedAt) ?? implied.startedAt,
      leaderboardLimit: values.leaderboardLimit,
      leaderboardIncludeExternal: values.leaderboardIncludeExternal,
      leaderboardIncludeBots: values.leaderboardIncludeBots,
      updatedAt: new Date(),
      ...overrides,
    })
    .where(eq(project.id, existing.id))
    .returning();
  assertProjectDatesOrdered(updated);
  if (updated.status !== existing.status) {
    await tx
      .insert(projectStatus)
      .values({ projectId: existing.id, status: updated.status });
    if (updated.status === "completed") {
      await startClosingRound(tx, existing.id);
    }
  }
  // Checked after the update, which locks the row against a submission.
  if (!isBoard && updated.reportDriveUrl !== existing.reportDriveUrl) {
    await assertReportLinkEditable(tx, existing.id);
  }
  return updated;
}

/** A completed project can't start after it ended, whichever path saves it. */
function assertProjectDatesOrdered(
  row: Pick<ProjectRow, "status" | "startedAt" | "endedAt">,
): void {
  if (
    row.status === "completed" &&
    row.startedAt !== null &&
    row.endedAt !== null &&
    toFormDate(row.startedAt) > toFormDate(row.endedAt)
  ) {
    throw new OperationError(
      "invalid",
      "Data rozpoczęcia nie może być późniejsza niż data zakończenia projektu.",
      "startedAt",
    );
  }
}

/** The database guards this too, but its error can't be shown at the field. */
async function assertSlugFree(tx: Transaction, slug: string): Promise<void> {
  const existing = await tx.query.project.findFirst({
    where: eq(project.slug, slug),
    columns: { id: true },
  });
  if (existing !== undefined) {
    throw new OperationError("conflict", PROJECT_SLUG_TAKEN_MESSAGE, "slug");
  }
}

async function requireProject(
  tx: Transaction,
  projectId: string,
): Promise<ProjectRow> {
  const existing = await tx.query.project.findFirst({
    where: eq(project.id, projectId),
  });
  if (existing === undefined) {
    throw new OperationError("not_found", "Nie znaleziono projektu.");
  }
  return existing;
}

/** The form hides the report link until then; the API has to say it. */
export function assertReportAllowed(
  status: ProjectStatusValue,
  reportDriveUrl: string | undefined,
): void {
  if (status !== "completed" && emptyToNull(reportDriveUrl) !== null) {
    throw new OperationError(
      "invalid",
      "Raport można dodać tylko do zakończonego projektu.",
    );
  }
}

/**
 * Changes only the given fields; roles, teams and repositories stay. Completing
 * the project sets its end date, as adding a status entry does; a project that
 * isn't completed has none.
 */
export async function updateProjectDetails(
  tx: Transaction,
  projectId: string,
  values: Partial<ProjectDetailsValues>,
  isBoard: boolean,
): Promise<{ before: ProjectRow; after: ProjectRow }> {
  const before = await requireProject(tx, projectId);
  const status = values.status ?? before.status;
  assertReportAllowed(status, values.reportDriveUrl);
  const after = await saveProjectFields(tx, before, values, {}, isBoard);
  return { before, after };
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
  isBoard: boolean,
  githubProject?: GithubProjectChange,
): Promise<number> {
  const existing = await requireProject(tx, projectId);
  // The form saves every field, so it must not undo a change made since it
  // was opened, e.g. a status set through the API.
  if (
    values.loadedUpdatedAt !== undefined &&
    values.loadedUpdatedAt !== existing.updatedAt.toISOString()
  ) {
    throw new OperationError("conflict", STALE_FORM_MESSAGE);
  }
  await saveProjectFields(
    tx,
    existing,
    values,
    {
      // The form sends every field, so a missing one is blank.
      productionUrl: emptyToNull(values.productionUrl),
      driveFolderUrl: emptyToNull(values.driveFolderUrl),
      projectCardDriveUrl: emptyToNull(values.projectCardDriveUrl),
      // The form only shows the report of a completed project, so otherwise
      // the stored link stays, as on every other path.
      reportDriveUrl:
        values.status === "completed"
          ? emptyToNull(values.reportDriveUrl)
          : undefined,
      ...githubProjectColumns(githubProject),
    },
    isBoard,
  );

  const definitions =
    values.projectRoles.length === 0
      ? []
      : await tx.query.roleDefinition.findMany({
          where: inArray(
            roleDefinition.id,
            values.projectRoles.map((role) => role.roleDefinitionId),
          ),
        });
  const definitionById = new Map(definitions.map((role) => [role.id, role]));
  // The form lists the project-wide roles only.
  const stored = await tx.query.roleAssignment.findMany({
    where: eq(roleAssignment.projectId, projectId),
    with: { roleDefinition: { columns: { scope: true } } },
  });
  const shown = stored.filter((row) => row.roleDefinition.scope === "project");
  if (
    values.projectRolesVersion !== undefined &&
    values.projectRolesVersion !== roleRowsVersion(shown)
  ) {
    throw new OperationError("conflict", STALE_ROLES_MESSAGE, "projectRoles");
  }
  await syncRoleAssignments(
    tx,
    shown,
    values.projectRoles.map((role) => {
      const definition = definitionById.get(role.roleDefinitionId);
      if (definition?.scope !== "project") {
        throw new OperationError(
          "invalid",
          "Wybrana rola nie jest rolą całego projektu.",
        );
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
  await linkRepositories(tx, projectId, repositories.added);
  return repositories.added.length;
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
