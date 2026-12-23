"use server";

import { and, eq, inArray } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { after } from "next/server";
import type * as z from "zod";

import type { Transaction } from "@/db";
import { db } from "@/db";
import { projectRepository, teamRepository } from "@/db/schema/github";
import { project, team } from "@/db/schema/projects";
import {
  createMappedGithubTeam,
  createProjectGithubTeams,
} from "@/lib/access/github-project-teams";
import type { AccessApprovals, AccessPreview } from "@/lib/access/operations";
import {
  commitWithAccessChanges,
  previewAccessChanges,
} from "@/lib/access/operations";
import { commitChange, previewChange } from "@/lib/access/prepared-change";
import type { CommittedWithRedirect } from "@/lib/access/redirect";
import { redirectUnlessResultsMatter } from "@/lib/access/redirect";
import type { Actor } from "@/lib/actor";
import { assertActorCan } from "@/lib/actor";
import { requireCurrentActor } from "@/lib/current-actor";
import { isGithubConfigured } from "@/lib/integrations/github";
import { syncRepositories } from "@/lib/integrations/github-activity";
import type { SyncResult } from "@/lib/integrations/github-activity";
import { OperationError } from "@/lib/operation-error";
import { assertCanManageProject } from "@/lib/projects/authorize";
import type { ClosingStep } from "@/lib/projects/closing";
import {
  requestReportTask,
  retryClosingReportTask,
  reviewProjectReport,
  setClosingStep,
  startProjectClosing,
  submitProjectReport,
} from "@/lib/projects/closing";
import type { ProjectStatusValue } from "@/lib/projects/mutations";
import {
  STALE_REPOSITORY_PLAN_MESSAGE,
  createProjectRepository,
  loadRepositoryTemplates,
  planNewRepository,
} from "@/lib/projects/new-repository";
import type {
  CreatedProjectRepository,
  NewRepositoryPlan,
} from "@/lib/projects/new-repository";
import {
  prepareAddProjectStatus,
  prepareCreateProject,
  prepareDeleteProject,
  prepareDeleteProjectStatus,
  prepareUpdateProject,
} from "@/lib/projects/operations";
import { createReportTask } from "@/lib/projects/report-task";
import {
  prepareAddTeamMember,
  prepareAssignProjectMemberToTeam,
  prepareCreateTeam,
  prepareDeleteTeam,
  prepareRemoveTeamMember,
  prepareUpdateTeam,
  prepareUpdateTeamMember,
} from "@/lib/projects/team-operations";
import { accessApprovalsSchema } from "@/lib/schemas/access";
import { teamRepositoryPermissionSchema } from "@/lib/schemas/github";
import type { TeamRepositoryPermission } from "@/lib/schemas/github";
import {
  projectFormSchema,
  teamMemberDetailsSchema,
} from "@/lib/schemas/projects";
import type {
  ProjectFormValues,
  ReportReviewValues,
  TeamFormInput,
  TeamMemberDetailsFormValues,
  assignProjectMemberToTeamSchema,
} from "@/lib/schemas/projects";
import { REPOSITORY_CHECK_FAILED_PREFIX } from "@/lib/schemas/repositories";
import type { NewRepositoryValues } from "@/lib/schemas/repositories";

async function requireProjectManager(projectId: string): Promise<Actor> {
  const actor = await requireCurrentActor();
  assertCanManageProject(actor, projectId);
  return actor;
}

/** Project pages are addressed by slug; this refreshes all of them. */
const PROJECT_PAGE = "/(app)/projects/[id]";

/** What the form's confirmation step chose besides saving in HRownik. */
export interface CreationOptions {
  /** Also create the conventional GitHub teams. */
  createGithubTeams?: boolean;
  /** Plan fingerprint the person confirmed for `input.newRepository`. */
  newRepositoryFingerprint?: string;
}

/** Refuses before anything is saved. */
function assertCanCreateGithubTeams(actor: Actor) {
  assertActorCan(
    actor,
    "integrations",
    "write",
    "Zespoły na GitHubie może tworzyć tylko zarząd.",
  );
  if (!isGithubConfigured()) {
    throw new OperationError(
      "conflict",
      "Integracja z GitHubem nie jest skonfigurowana.",
    );
  }
}

/** The save is committed by now, so a GitHub failure is only reported. */
async function tryGithub(create: () => Promise<string[]>): Promise<string[]> {
  try {
    return await create();
  } catch (error) {
    console.warn("[access] creating GitHub teams failed:", error);
    const reason =
      error instanceof OperationError
        ? error.message
        : "Spróbuj ponownie w Ustawienia → GitHub → Zespoły („Utwórz brakujące”).";
    return [`Nie udało się utworzyć zespołów na GitHubie. ${reason}`];
  }
}

/** Redirects to the project unless there is a GitHub result to report. */
export async function createProject(
  input: ProjectFormValues,
  { createGithubTeams = false, newRepositoryFingerprint }: CreationOptions = {},
): Promise<{
  redirectTo: string;
  githubNotices: string[];
  createdRepository: string | null;
}> {
  const { newRepository, ...values } = input;
  const actor = await requireCurrentActor();
  const change = await prepareCreateProject(actor, values);
  if (createGithubTeams) {
    assertCanCreateGithubTeams(actor);
  }
  if (newRepository !== undefined) {
    // Refused before anything is saved: the confirmed plan must still hold.
    try {
      const plan = await planNewRepository(actor, null, newRepository);
      if (plan.fingerprint !== newRepositoryFingerprint) {
        throw new OperationError("conflict", STALE_REPOSITORY_PLAN_MESSAGE);
      }
    } catch (error) {
      if (error instanceof OperationError) {
        throw new OperationError(
          error.code,
          `${REPOSITORY_CHECK_FAILED_PREFIX}${error.message}`,
        );
      }
      console.warn("[github] checking the new repository failed:", error);
      throw new OperationError(
        "conflict",
        `${REPOSITORY_CHECK_FAILED_PREFIX}GitHub nie odpowiedział. Spróbuj ponownie za chwilę.`,
      );
    }
  }
  const { result } = await commitChange(change, {});
  const redirectTo = `/projects/${result.project.slug}${result.repositoryCount > 0 ? "?ingestActivity=1" : ""}`;
  if (!createGithubTeams && newRepository === undefined) {
    redirect(redirectTo);
  }
  const githubNotices = createGithubTeams
    ? await tryGithub(async () =>
        createProjectGithubTeams(result.project, actor.permissions.memberId),
      )
    : [];
  let createdRepository: string | null = null;
  if (newRepository !== undefined) {
    try {
      const created = await createProjectRepository(
        actor,
        result.project.id,
        newRepository,
        newRepositoryFingerprint ?? "",
      );
      createdRepository = created.fullName;
    } catch (error) {
      console.warn("[github] creating the project's repository failed:", error);
      githubNotices.push(
        error instanceof OperationError
          ? error.message
          : "Nie udało się utworzyć repozytorium na GitHubie. Utwórz je na stronie projektu.",
      );
    }
  }
  revalidatePath("/projects");
  revalidatePath("/settings/github", "layout");
  return { redirectTo, githubNotices, createdRepository };
}

/** The templates for the dialog, read when it opens. */
export async function listRepositoryTemplates() {
  const actor = await requireCurrentActor();
  return loadRepositoryTemplates(actor);
}

/** What creating a repository would do on GitHub; changes nothing. */
export async function previewNewRepository(
  projectId: string | null,
  input: NewRepositoryValues,
): Promise<NewRepositoryPlan> {
  const actor = await requireCurrentActor();
  if (projectId !== null) {
    assertCanManageProject(actor, projectId);
  }
  return planNewRepository(actor, projectId, input);
}

/** Creates the confirmed repository for an existing project and links it. */
export async function createNewProjectRepository(
  projectId: string,
  input: NewRepositoryValues,
  confirmedFingerprint: string,
): Promise<CreatedProjectRepository> {
  const actor = await requireCurrentActor();
  assertCanManageProject(actor, projectId);
  const created = await createProjectRepository(
    actor,
    projectId,
    input,
    confirmedFingerprint,
  );
  revalidatePath(PROJECT_PAGE, "page");
  revalidatePath("/settings/github", "layout");
  after(async () => {
    try {
      const repos = await db.query.projectRepository.findMany({
        where: eq(projectRepository.id, created.projectRepositoryId),
      });
      await syncRepositories(repos);
    } catch (error) {
      // A repository GitHub is still filling is read again later.
      console.warn("[github] activity backfill failed:", error);
    }
  });
  return created;
}

/** Platform changes of saving the project form (status, project roles). */
export async function previewUpdateProject(
  projectId: string,
  input: ProjectFormValues,
): Promise<AccessPreview> {
  const actor = await requireCurrentActor();
  return previewChange(await prepareUpdateProject(actor, projectId, input));
}

export async function updateProject(
  projectId: string,
  input: ProjectFormValues,
  approved: AccessApprovals = {},
): Promise<CommittedWithRedirect> {
  const actor = await requireCurrentActor();
  const change = await prepareUpdateProject(actor, projectId, input);
  const before = await db.query.project.findFirst({
    where: eq(project.id, projectId),
    columns: { status: true },
  });
  const { result: addedRepositoryCount, executions } = await commitChange(
    change,
    accessApprovalsSchema.parse(approved),
  );

  const values = projectFormSchema.parse(input);
  const { slug } = values;
  if (
    values.createReportTask === true &&
    values.status === "completed" &&
    before?.status !== "completed"
  ) {
    // Never throws: a failure shows on the project page with a retry.
    await createReportTask(projectId);
  }
  // The slug may have changed, so refresh every project page and the list.
  revalidatePath(PROJECT_PAGE, "page");
  revalidatePath("/projects");
  revalidatePath("/settings/github", "layout");
  return redirectUnlessResultsMatter(
    `/projects/${slug}${addedRepositoryCount > 0 ? "?ingestActivity=1" : ""}`,
    executions,
  );
}

export async function createTeam(
  projectId: string,
  input: TeamFormInput,
  { createGithubTeams = false }: CreationOptions = {},
): Promise<{ githubNotices: string[] }> {
  const actor = await requireCurrentActor();
  const { change, project: teamProject } = await prepareCreateTeam(
    actor,
    projectId,
    input,
  );
  if (createGithubTeams) {
    assertCanCreateGithubTeams(actor);
  }
  const { result } = await commitChange(change, {});
  const githubNotices = createGithubTeams
    ? await tryGithub(async () =>
        createMappedGithubTeam(
          { ...result, project: teamProject },
          actor.permissions.memberId,
        ),
      )
    : [];
  revalidatePath(PROJECT_PAGE, "page");
  return { githubNotices };
}

export async function updateTeam(teamId: string, input: TeamFormInput) {
  const actor = await requireCurrentActor();
  const { change } = await prepareUpdateTeam(actor, teamId, input);
  await commitChange(change, {});
  revalidatePath(PROJECT_PAGE, "page");
}

export async function previewDeleteTeam(
  teamId: string,
): Promise<AccessPreview> {
  const actor = await requireCurrentActor();
  const { change } = await prepareDeleteTeam(actor, teamId);
  return previewChange(change);
}

export async function deleteTeam(
  teamId: string,
  approved: AccessApprovals = {},
) {
  const actor = await requireCurrentActor();
  const { change } = await prepareDeleteTeam(actor, teamId);
  const { executions } = await commitChange(
    change,
    accessApprovalsSchema.parse(approved),
  );
  revalidatePath(PROJECT_PAGE, "page");
  return { executions };
}

export async function previewAddTeamMember(
  teamId: string,
  memberId: string,
  roleDefinitionId: string,
): Promise<AccessPreview> {
  const actor = await requireCurrentActor();
  const { change } = await prepareAddTeamMember(actor, teamId, {
    memberId,
    roleDefinitionId,
  });
  return previewChange(change);
}

export async function addTeamMember(
  teamId: string,
  memberId: string,
  roleDefinitionId: string,
  approved: AccessApprovals = {},
) {
  const actor = await requireCurrentActor();
  const { change } = await prepareAddTeamMember(actor, teamId, {
    memberId,
    roleDefinitionId,
  });
  const { executions } = await commitChange(
    change,
    accessApprovalsSchema.parse(approved),
  );
  revalidatePath(PROJECT_PAGE, "page");
  return { executions };
}

export async function previewAssignProjectMemberToTeam(
  input: z.input<typeof assignProjectMemberToTeamSchema>,
): Promise<AccessPreview> {
  const actor = await requireCurrentActor();
  return previewChange(await prepareAssignProjectMemberToTeam(actor, input));
}

export async function assignProjectMemberToTeam(
  input: z.input<typeof assignProjectMemberToTeamSchema>,
  approved: AccessApprovals = {},
) {
  const actor = await requireCurrentActor();
  const { executions } = await commitChange(
    await prepareAssignProjectMemberToTeam(actor, input),
    accessApprovalsSchema.parse(approved),
  );

  revalidatePath(PROJECT_PAGE, "page");
  revalidatePath(`${PROJECT_PAGE}/activity`, "page");
  return { executions };
}

export async function previewUpdateTeamMemberDetails(
  teamMemberId: string,
  input: TeamMemberDetailsFormValues,
): Promise<AccessPreview> {
  const values = teamMemberDetailsSchema.parse(input);
  const actor = await requireCurrentActor();
  const { change } = await prepareUpdateTeamMember(actor, teamMemberId, {
    ...values,
    leftAt: values.leftAt ?? "",
  });
  return previewChange(change);
}

export async function updateTeamMemberDetails(
  teamMemberId: string,
  input: TeamMemberDetailsFormValues,
  approved: AccessApprovals = {},
) {
  const values = teamMemberDetailsSchema.parse(input);
  const actor = await requireCurrentActor();
  const { change } = await prepareUpdateTeamMember(
    actor,
    teamMemberId,
    // The form sends every field, so a missing end date is a blank one.
    { ...values, leftAt: values.leftAt ?? "" },
  );
  const { executions } = await commitChange(
    change,
    accessApprovalsSchema.parse(approved),
  );

  revalidatePath(PROJECT_PAGE, "page");
  return { executions };
}

export async function previewRemoveTeamMember(
  teamMemberId: string,
): Promise<AccessPreview> {
  const actor = await requireCurrentActor();
  const { change } = await prepareRemoveTeamMember(actor, teamMemberId);
  return previewChange(change);
}

export async function removeTeamMember(
  teamMemberId: string,
  approved: AccessApprovals = {},
) {
  const actor = await requireCurrentActor();
  const { change } = await prepareRemoveTeamMember(actor, teamMemberId);
  const { executions } = await commitChange(
    change,
    accessApprovalsSchema.parse(approved),
  );
  revalidatePath(PROJECT_PAGE, "page");
  return { executions };
}

// Repository assignments have no API yet, so they still call the access
// machinery directly instead of going through a shared operation.
async function prepareTeamRepositories(
  teamId: string,
  projectRepositoryIds: string[],
) {
  const teamRow = await db.query.team.findFirst({ where: eq(team.id, teamId) });
  if (teamRow === undefined) {
    throw new OperationError("not_found", "Nie znaleziono zespołu.");
  }
  const { permissions } = await requireProjectManager(teamRow.projectId);
  const mutate = async (tx: Transaction) => {
    // Keep the permission chosen for repositories that stay assigned.
    const previous = await tx.query.teamRepository.findMany({
      where: eq(teamRepository.teamId, teamId),
    });
    const kept = new Map(
      previous.map((row) => [row.projectRepositoryId, row.permission]),
    );
    await tx.delete(teamRepository).where(eq(teamRepository.teamId, teamId));
    if (projectRepositoryIds.length > 0) {
      const repos = await tx.query.projectRepository.findMany({
        where: and(
          eq(projectRepository.projectId, teamRow.projectId),
          inArray(projectRepository.id, projectRepositoryIds),
        ),
      });
      if (repos.length > 0) {
        await tx.insert(teamRepository).values(
          repos.map((repo) => ({
            teamId,
            projectRepositoryId: repo.id,
            permission: kept.get(repo.id) ?? "push",
          })),
        );
      }
    }
  };
  return { teamRow, permissions, mutate };
}

/** GitHub repository permissions the assignment would change. */
export async function previewUpdateTeamRepositories(
  teamId: string,
  projectRepositoryIds: string[],
): Promise<AccessPreview> {
  const { permissions, mutate } = await prepareTeamRepositories(
    teamId,
    projectRepositoryIds,
  );
  return previewAccessChanges(mutate, { memberIds: [], permissions });
}

export async function updateTeamRepositories(
  teamId: string,
  projectRepositoryIds: string[],
  approved: AccessApprovals = {},
) {
  const { permissions, mutate } = await prepareTeamRepositories(
    teamId,
    projectRepositoryIds,
  );
  const { executions } = await commitWithAccessChanges(mutate, {
    memberIds: [],
    permissions,
    approved: accessApprovalsSchema.parse(approved),
    origin: "team.repositories.update",
  });
  revalidatePath(PROJECT_PAGE, "page");
  return { executions };
}

async function prepareAssignRepoToTeam(
  projectRepositoryId: string,
  teamId: string,
  permission: TeamRepositoryPermission,
) {
  const parsedPermission = teamRepositoryPermissionSchema.parse(permission);
  const repo = await db.query.projectRepository.findFirst({
    where: eq(projectRepository.id, projectRepositoryId),
  });
  if (repo === undefined) {
    throw new OperationError("not_found", "Nie znaleziono repozytorium.");
  }
  const { permissions } = await requireProjectManager(repo.projectId);
  const teamRow = await db.query.team.findFirst({ where: eq(team.id, teamId) });
  if (teamRow === undefined) {
    throw new OperationError("not_found", "Nie znaleziono zespołu.");
  }
  if (teamRow.projectId !== repo.projectId) {
    throw new OperationError(
      "invalid",
      "Zespół i repozytorium muszą należeć do tego samego projektu.",
    );
  }
  const mutate = async (tx: Transaction) => {
    await tx
      .insert(teamRepository)
      .values({
        teamId,
        projectRepositoryId,
        permission: parsedPermission,
      })
      .onConflictDoUpdate({
        target: [teamRepository.teamId, teamRepository.projectRepositoryId],
        set: { permission: parsedPermission },
      });
  };
  return { repo, permissions, mutate };
}

/** Assigns a new repository to several teams of its project in one step. */
async function prepareAssignRepoToTeams(
  projectRepositoryId: string,
  assignments: { teamId: string; permission: TeamRepositoryPermission }[],
) {
  const prepared = await Promise.all(
    assignments.map(async ({ teamId, permission }) =>
      prepareAssignRepoToTeam(projectRepositoryId, teamId, permission),
    ),
  );
  const first = prepared.at(0);
  if (first === undefined) {
    throw new OperationError("invalid", "Wybierz zespół.");
  }
  const { permissions } = first;
  const mutate = async (tx: Transaction) => {
    for (const { mutate: step } of prepared) {
      await step(tx);
    }
  };
  return { permissions, mutate };
}

export async function previewAssignRepoToTeams(
  projectRepositoryId: string,
  assignments: { teamId: string; permission: TeamRepositoryPermission }[],
): Promise<AccessPreview> {
  const { permissions, mutate } = await prepareAssignRepoToTeams(
    projectRepositoryId,
    assignments,
  );
  return previewAccessChanges(mutate, { memberIds: [], permissions });
}

export async function assignRepoToTeams(
  projectRepositoryId: string,
  assignments: { teamId: string; permission: TeamRepositoryPermission }[],
  approved: AccessApprovals = {},
) {
  const { permissions, mutate } = await prepareAssignRepoToTeams(
    projectRepositoryId,
    assignments,
  );
  const { executions } = await commitWithAccessChanges(mutate, {
    memberIds: [],
    permissions,
    approved: accessApprovalsSchema.parse(approved),
    origin: "team.repositories.assign",
  });
  revalidatePath(PROJECT_PAGE, "page");
  return { executions };
}

export async function previewAssignRepoToTeam(
  projectRepositoryId: string,
  teamId: string,
  permission: TeamRepositoryPermission = "push",
): Promise<AccessPreview> {
  const { permissions, mutate } = await prepareAssignRepoToTeam(
    projectRepositoryId,
    teamId,
    permission,
  );
  return previewAccessChanges(mutate, { memberIds: [], permissions });
}

export async function assignRepoToTeam(
  projectRepositoryId: string,
  teamId: string,
  permission: TeamRepositoryPermission = "push",
  approved: AccessApprovals = {},
) {
  const { permissions, mutate } = await prepareAssignRepoToTeam(
    projectRepositoryId,
    teamId,
    permission,
  );
  const { executions } = await commitWithAccessChanges(mutate, {
    memberIds: [],
    permissions,
    approved: accessApprovalsSchema.parse(approved),
    origin: "team.repositories.assign",
  });
  revalidatePath(PROJECT_PAGE, "page");
  return { executions };
}

/** Manual "Synchronizuj aktywność" button — initial data collection or a
 * one-off catch-up, on top of the ongoing webhook-driven sync. */
export async function syncProjectActivity(
  projectId: string,
): Promise<SyncResult[]> {
  await requireProjectManager(projectId);

  const repos = await db.query.projectRepository.findMany({
    where: eq(projectRepository.projectId, projectId),
  });
  const results = await syncRepositories(repos);
  revalidatePath(PROJECT_PAGE, "page");
  return results;
}

export async function previewAddProjectStatusEntry(
  projectId: string,
  status: ProjectStatusValue,
): Promise<AccessPreview> {
  const actor = await requireCurrentActor();
  return previewChange(await prepareAddProjectStatus(actor, projectId, status));
}

export async function addProjectStatusEntry(
  projectId: string,
  status: ProjectStatusValue,
  approved: AccessApprovals = {},
) {
  const actor = await requireCurrentActor();
  const { executions } = await commitChange(
    await prepareAddProjectStatus(actor, projectId, status),
    accessApprovalsSchema.parse(approved),
  );
  revalidatePath(PROJECT_PAGE, "page");
  return { executions };
}

export async function previewDeleteProjectStatusEntry(
  statusEntryId: string,
): Promise<AccessPreview> {
  const actor = await requireCurrentActor();
  const change = await prepareDeleteProjectStatus(actor, statusEntryId);
  return previewChange(change);
}

export async function deleteProjectStatusEntry(
  statusEntryId: string,
  approved: AccessApprovals = {},
) {
  const actor = await requireCurrentActor();
  const change = await prepareDeleteProjectStatus(actor, statusEntryId);
  const { executions } = await commitChange(
    change,
    accessApprovalsSchema.parse(approved),
  );
  revalidatePath(PROJECT_PAGE, "page");
  return { executions };
}

/** Access the project's members lose when it's deleted. */
export async function previewDeleteProject(
  projectId: string,
): Promise<AccessPreview> {
  const actor = await requireCurrentActor();
  return previewChange(await prepareDeleteProject(actor, projectId));
}

export async function deleteProject(
  projectId: string,
  approved: AccessApprovals = {},
): Promise<CommittedWithRedirect> {
  const actor = await requireCurrentActor();
  const { executions } = await commitChange(
    await prepareDeleteProject(actor, projectId),
    accessApprovalsSchema.parse(approved),
  );

  revalidatePath("/projects");
  return redirectUnlessResultsMatter("/projects", executions);
}

/** Runs a step of the closing procedure and refreshes the project page. */
async function changeClosing(change: (actor: Actor) => Promise<void>) {
  await change(await requireCurrentActor());
  revalidatePath(PROJECT_PAGE, "page");
}

export async function startClosingProcedure(projectId: string) {
  await changeClosing(async (actor) => startProjectClosing(actor, projectId));
}

export async function setProjectClosingStep(
  projectId: string,
  step: ClosingStep,
  done: boolean,
) {
  await changeClosing(async (actor) =>
    setClosingStep(actor, projectId, step, done),
  );
}

export async function submitReport(projectId: string) {
  await changeClosing(async (actor) => submitProjectReport(actor, projectId));
}

export async function reviewReport(
  projectId: string,
  input: ReportReviewValues,
) {
  await changeClosing(async (actor) =>
    reviewProjectReport(actor, projectId, input),
  );
}

export async function createProjectReportTask(projectId: string) {
  await changeClosing(async (actor) => requestReportTask(actor, projectId));
}

export async function closeProjectReportTask(projectId: string) {
  await changeClosing(async (actor) =>
    retryClosingReportTask(actor, projectId),
  );
}
