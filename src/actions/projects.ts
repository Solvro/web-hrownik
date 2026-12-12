"use server";

import { and, eq, inArray } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import * as z from "zod";

import type { Transaction } from "@/db";
import { db } from "@/db";
import { projectRepository, teamRepository } from "@/db/schema/github";
import { member } from "@/db/schema/members";
import { project, projectStatus, team, teamMember } from "@/db/schema/projects";
import type { AccessApprovals, AccessPreview } from "@/lib/access/operations";
import {
  commitWithAccessChanges,
  previewAccessChanges,
} from "@/lib/access/operations";
import type { CommittedWithRedirect } from "@/lib/access/redirect";
import { redirectUnlessResultsMatter } from "@/lib/access/redirect";
import { getCurrentMember } from "@/lib/current-member";
import { repositorySelectionId } from "@/lib/github-repository-id";
import { syncRepositories } from "@/lib/integrations/github-activity";
import type { SyncResult } from "@/lib/integrations/github-activity";
import {
  assertRepositoriesUnlinked,
  requireOrgRepos,
} from "@/lib/integrations/github-repositories";
import { parseFormDate } from "@/lib/members/role-assignments";
import { can, canManageProject, getMemberPermissions } from "@/lib/permissions";
import type {
  ProjectRepositoryChange,
  ProjectStatusValue,
} from "@/lib/projects/mutations";
import {
  addProjectStatus,
  assignMemberToTeam,
  deleteProjectRecord,
  deleteProjectStatusRecord,
  deleteTeamRecord,
  insertTeamMember,
  leaveTeam,
  projectFormMemberIds,
  projectMemberIds,
  updateProjectRecord,
  updateTeamMemberRow,
} from "@/lib/projects/mutations";
import { accessApprovalsSchema } from "@/lib/schemas/access";
import { teamRepositoryPermissionSchema } from "@/lib/schemas/github";
import type { TeamRepositoryPermission } from "@/lib/schemas/github";
import { projectFormSchema, teamFormSchema } from "@/lib/schemas/projects";
import type { ProjectFormValues, TeamFormInput } from "@/lib/schemas/projects";

const assignProjectMemberToTeamSchema = z.object({
  projectId: z.string().trim().min(1),
  memberId: z.string().trim().min(1),
  teamId: z.string().trim().min(1),
  newTeamName: z.string().trim().optional(),
  roleDefinitionId: z.string().trim().min(1, "Wybierz rolę"),
});

export async function createProject(input: ProjectFormValues) {
  const currentMember = await getCurrentMember();
  if (currentMember === null) {
    throw new Error("Unauthorized");
  }
  const permissions = await getMemberPermissions(currentMember.id);
  if (!can(permissions, "projects", "write")) {
    throw new Error("Tylko zarząd może tworzyć projekty.");
  }

  const values = projectFormSchema.parse(input);

  // Resolve GitHub ids before creating anything, so a GitHub outage doesn't
  // leave a half-created project behind.
  const matchedRepos = await requireOrgRepos(values.repositoryIds);
  await assertRepositoriesUnlinked(matchedRepos.map((repo) => String(repo.id)));

  const created = await db.transaction(async (tx) => {
    const [projectRow] = await tx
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
        startedAt: parseFormDate(values.startedAt) ?? new Date(),
        leaderboardLimit: values.leaderboardLimit,
        leaderboardIncludeExternal: values.leaderboardIncludeExternal,
        leaderboardIncludeBots: values.leaderboardIncludeBots,
      })
      .returning();

    await tx.insert(projectStatus).values({
      projectId: projectRow.id,
      status: values.status,
    });

    if (values.repositoryIds.length > 0) {
      await tx
        .insert(projectRepository)
        .values(
          matchedRepos.map((repo) => ({
            projectId: projectRow.id,
            githubRepoFullName: repo.fullName,
            githubRepoId: String(repo.id),
          })),
        )
        .returning();
    }

    return projectRow;
  });

  redirect(
    `/projects/${created.slug}${matchedRepos.length > 0 ? "?ingestActivity=1" : ""}`,
  );
}

async function prepareUpdateProject(
  projectId: string,
  input: ProjectFormValues,
) {
  const permissions = await assertCanManageProject(projectId);
  const values = projectFormSchema.parse(input);
  const memberIds = await projectFormMemberIds(db, projectId, values);
  return { permissions, values, memberIds };
}

/**
 * Platform changes of saving the project form (status, project roles).
 * Repository links don't affect member access, so the preview skips
 * resolving them on GitHub.
 */
export async function previewUpdateProject(
  projectId: string,
  input: ProjectFormValues,
): Promise<AccessPreview> {
  const { permissions, values, memberIds } = await prepareUpdateProject(
    projectId,
    input,
  );
  const repositories = await resolveProjectRepositories(
    projectId,
    values.repositoryIds,
  );
  return previewAccessChanges(
    async (tx) => updateProjectRecord(tx, projectId, values, repositories),
    { memberIds, permissions },
  );
}

export async function updateProject(
  projectId: string,
  input: ProjectFormValues,
  approved: AccessApprovals = {},
): Promise<CommittedWithRedirect> {
  const { permissions, values, memberIds } = await prepareUpdateProject(
    projectId,
    input,
  );
  const repositories = await resolveProjectRepositories(
    projectId,
    values.repositoryIds,
  );

  const { result: addedRepositoryCount, executions } =
    await commitWithAccessChanges(
      async (tx) => updateProjectRecord(tx, projectId, values, repositories),
      {
        memberIds,
        permissions,
        approved: accessApprovalsSchema.parse(approved),
        origin: "project.update",
      },
    );

  revalidatePath(`/projects/${values.slug}`);
  revalidatePath("/settings/github", "layout");
  return redirectUnlessResultsMatter(
    `/projects/${values.slug}${addedRepositoryCount > 0 ? "?ingestActivity=1" : ""}`,
    executions,
  );
}

/** Which linked repositories to unlink and which org repositories to link,
 * so the project's repositories match `repositoryIds`. Unlinking
 * takes collected activity and team assignments with it. Everything is
 * validated and resolved on GitHub before the database is touched. */
async function resolveProjectRepositories(
  projectId: string,
  repositoryIds: string[],
): Promise<ProjectRepositoryChange> {
  const wanted = new Set(repositoryIds);
  const current = await db.query.projectRepository.findMany({
    where: eq(projectRepository.projectId, projectId),
  });
  const currentIds = new Set(
    current.map((repo) => repositorySelectionId(repo)),
  );
  const toAdd = [...wanted].filter((id) => !currentIds.has(id));
  const matched = await requireOrgRepos(toAdd);
  await assertRepositoriesUnlinked(matched.map((repo) => String(repo.id)));

  return {
    removedIds: current
      .filter((repo) => !wanted.has(repositorySelectionId(repo)))
      .map((repo) => repo.id),
    added: matched.map((repo) => ({ fullName: repo.fullName, id: repo.id })),
  };
}

export async function createTeam(projectId: string, input: TeamFormInput) {
  await assertCanManageProject(projectId);
  const values = teamFormSchema.parse(input);

  await db.insert(team).values({ projectId, ...values });
  revalidatePath(`/projects/${projectId}`);
}

export async function updateTeam(teamId: string, input: TeamFormInput) {
  const teamRow = await db.query.team.findFirst({ where: eq(team.id, teamId) });
  if (teamRow === undefined) {
    throw new Error("Nie znaleziono zespołu.");
  }
  await assertCanManageProject(teamRow.projectId);
  const values = teamFormSchema.parse(input);

  await db.update(team).set(values).where(eq(team.id, teamId));
  revalidatePath(`/projects/${teamRow.projectId}`);
}

async function prepareDeleteTeam(teamId: string) {
  const teamRow = await db.query.team.findFirst({
    where: eq(team.id, teamId),
    with: { members: true, repositories: true },
  });
  if (teamRow === undefined) {
    throw new Error("Nie znaleziono zespołu.");
  }
  const permissions = await assertCanManageProject(teamRow.projectId);
  if (teamRow.members.length > 0 || teamRow.repositories.length > 0) {
    throw new Error(
      "Można usunąć tylko pusty zespół bez członków i repozytoriów.",
    );
  }
  return {
    permissions,
    teamRow,
    // An empty team grants nobody anything; deleting it only drops its rules.
    memberIds: [] as string[],
    mutate: async (tx: Transaction) => deleteTeamRecord(tx, teamId),
  };
}

export async function previewDeleteTeam(
  teamId: string,
): Promise<AccessPreview> {
  const { permissions, memberIds, mutate } = await prepareDeleteTeam(teamId);
  return previewAccessChanges(mutate, { memberIds, permissions });
}

export async function deleteTeam(
  teamId: string,
  approved: AccessApprovals = {},
) {
  const { permissions, teamRow, memberIds, mutate } =
    await prepareDeleteTeam(teamId);
  const { executions } = await commitWithAccessChanges(mutate, {
    memberIds,
    permissions,
    approved: accessApprovalsSchema.parse(approved),
    origin: "team.delete",
  });
  revalidatePath(`/projects/${teamRow.projectId}`);
  return { executions };
}

async function prepareAddTeamMember(
  teamId: string,
  memberId: string,
  roleDefinitionId: string,
) {
  const teamRow = await db.query.team.findFirst({ where: eq(team.id, teamId) });
  if (teamRow === undefined) {
    throw new Error("Nie znaleziono zespołu.");
  }
  const permissions = await assertCanManageProject(teamRow.projectId);

  const memberRow = await db.query.member.findFirst({
    where: eq(member.id, memberId),
  });
  if (memberRow === undefined) {
    throw new Error("Nie znaleziono członka.");
  }
  return {
    permissions,
    teamRow,
    memberRow,
    memberIds: [memberId],
    mutate: async (tx: Transaction) =>
      insertTeamMember(tx, { teamId, memberId, roleDefinitionId }),
  };
}

export async function previewAddTeamMember(
  teamId: string,
  memberId: string,
  roleDefinitionId: string,
): Promise<AccessPreview> {
  const { permissions, memberIds, mutate } = await prepareAddTeamMember(
    teamId,
    memberId,
    roleDefinitionId,
  );
  return previewAccessChanges(mutate, { memberIds, permissions });
}

export async function addTeamMember(
  teamId: string,
  memberId: string,
  roleDefinitionId: string,
  approved: AccessApprovals = {},
) {
  const { permissions, teamRow, memberIds, mutate } =
    await prepareAddTeamMember(teamId, memberId, roleDefinitionId);
  const { executions } = await commitWithAccessChanges(mutate, {
    memberIds,
    permissions,
    approved: accessApprovalsSchema.parse(approved),
    origin: "team.member.add",
  });
  revalidatePath(`/projects/${teamRow.projectId}`);
  return { executions };
}

async function prepareAssignProjectMemberToTeam(
  input: z.input<typeof assignProjectMemberToTeamSchema>,
) {
  const values = assignProjectMemberToTeamSchema.parse(input);
  const permissions = await assertCanManageProject(values.projectId);

  const memberRow = await db.query.member.findFirst({
    where: eq(member.id, values.memberId),
  });
  if (memberRow === undefined) {
    throw new Error("Nie znaleziono członka.");
  }
  return {
    permissions,
    values,
    memberRow,
    memberIds: [memberRow.id],
    mutate: async (tx: Transaction) => assignMemberToTeam(tx, values),
  };
}

export async function previewAssignProjectMemberToTeam(
  input: z.input<typeof assignProjectMemberToTeamSchema>,
): Promise<AccessPreview> {
  const { permissions, memberIds, mutate } =
    await prepareAssignProjectMemberToTeam(input);
  return previewAccessChanges(mutate, { memberIds, permissions });
}

export async function assignProjectMemberToTeam(
  input: z.input<typeof assignProjectMemberToTeamSchema>,
  approved: AccessApprovals = {},
) {
  const { permissions, values, memberIds, mutate } =
    await prepareAssignProjectMemberToTeam(input);
  const { executions } = await commitWithAccessChanges(mutate, {
    memberIds,
    permissions,
    approved: accessApprovalsSchema.parse(approved),
    origin: "team.member.add",
  });

  revalidatePath(`/projects/${values.projectId}`);
  revalidatePath(`/projects/${values.projectId}/activity`);
  return { executions };
}

async function prepareUpdateTeamMemberDetails(
  teamMemberId: string,
  input: { roleDefinitionId: string; joinedAt: string; leftAt: string },
) {
  const membership = await db.query.teamMember.findFirst({
    where: eq(teamMember.id, teamMemberId),
    with: { team: true, member: true },
  });
  if (membership === undefined) {
    throw new Error("Nie znaleziono członkostwa w zespole.");
  }
  const permissions = await assertCanManageProject(membership.team.projectId);

  const joinedAt = parseFormDate(input.joinedAt);
  if (joinedAt === null) {
    throw new Error("Podaj datę dołączenia do zespołu.");
  }
  const leftAt = parseFormDate(input.leftAt);
  return {
    permissions,
    membership,
    leftAt,
    memberIds: [membership.memberId],
    mutate: async (tx: Transaction) =>
      updateTeamMemberRow(tx, teamMemberId, {
        roleDefinitionId: input.roleDefinitionId,
        joinedAt,
        leftAt,
      }),
  };
}

export async function previewUpdateTeamMemberDetails(
  teamMemberId: string,
  input: { roleDefinitionId: string; joinedAt: string; leftAt: string },
): Promise<AccessPreview> {
  const { permissions, memberIds, mutate } =
    await prepareUpdateTeamMemberDetails(teamMemberId, input);
  return previewAccessChanges(mutate, { memberIds, permissions });
}

export async function updateTeamMemberDetails(
  teamMemberId: string,
  input: { roleDefinitionId: string; joinedAt: string; leftAt: string },
  approved: AccessApprovals = {},
) {
  const { permissions, membership, memberIds, mutate } =
    await prepareUpdateTeamMemberDetails(teamMemberId, input);
  const { executions } = await commitWithAccessChanges(mutate, {
    memberIds,
    permissions,
    approved: accessApprovalsSchema.parse(approved),
    origin: "team.member.update",
  });

  revalidatePath(`/projects/${membership.team.projectId}`);
  return { executions };
}

async function prepareRemoveTeamMember(teamMemberId: string) {
  const membership = await db.query.teamMember.findFirst({
    where: eq(teamMember.id, teamMemberId),
    with: { team: true, member: true },
  });
  if (membership === undefined) {
    throw new Error("Nie znaleziono członkostwa w zespole.");
  }
  const permissions = await assertCanManageProject(membership.team.projectId);
  return {
    permissions,
    membership,
    memberIds: [membership.memberId],
    mutate: async (tx: Transaction) => leaveTeam(tx, teamMemberId),
  };
}

export async function previewRemoveTeamMember(
  teamMemberId: string,
): Promise<AccessPreview> {
  const { permissions, memberIds, mutate } =
    await prepareRemoveTeamMember(teamMemberId);
  return previewAccessChanges(mutate, { memberIds, permissions });
}

export async function removeTeamMember(
  teamMemberId: string,
  approved: AccessApprovals = {},
) {
  const { permissions, membership, memberIds, mutate } =
    await prepareRemoveTeamMember(teamMemberId);
  const { executions } = await commitWithAccessChanges(mutate, {
    memberIds,
    permissions,
    approved: accessApprovalsSchema.parse(approved),
    origin: "team.member.remove",
  });
  revalidatePath(`/projects/${membership.team.projectId}`);
  return { executions };
}

async function prepareTeamRepositories(
  teamId: string,
  projectRepositoryIds: string[],
) {
  const teamRow = await db.query.team.findFirst({ where: eq(team.id, teamId) });
  if (teamRow === undefined) {
    throw new Error("Nie znaleziono zespołu.");
  }
  const permissions = await assertCanManageProject(teamRow.projectId);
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
  const { teamRow, permissions, mutate } = await prepareTeamRepositories(
    teamId,
    projectRepositoryIds,
  );
  const { executions } = await commitWithAccessChanges(mutate, {
    memberIds: [],
    permissions,
    approved: accessApprovalsSchema.parse(approved),
    origin: "team.repositories.update",
  });
  revalidatePath(`/projects/${teamRow.projectId}`);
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
    throw new Error("Nie znaleziono repozytorium.");
  }
  const permissions = await assertCanManageProject(repo.projectId);
  const teamRow = await db.query.team.findFirst({ where: eq(team.id, teamId) });
  if (teamRow === undefined) {
    throw new Error("Nie znaleziono zespołu.");
  }
  if (teamRow.projectId !== repo.projectId) {
    throw new Error(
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
  const { repo, permissions, mutate } = await prepareAssignRepoToTeam(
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
  revalidatePath(`/projects/${repo.projectId}`);
  return { executions };
}

/** Manual "Synchronizuj aktywność" button — initial data collection or a
 * one-off catch-up, on top of the ongoing webhook-driven sync. */
export async function syncProjectActivity(
  projectId: string,
): Promise<SyncResult[]> {
  await assertCanManageProject(projectId);

  const repos = await db.query.projectRepository.findMany({
    where: eq(projectRepository.projectId, projectId),
  });
  const results = await syncRepositories(repos);
  revalidatePath(`/projects/${projectId}`);
  return results;
}

async function prepareProjectStatusChange(projectId: string) {
  const permissions = await assertCanManageProject(projectId);
  return { permissions, memberIds: await projectMemberIds(db, projectId) };
}

export async function previewAddProjectStatusEntry(
  projectId: string,
  status: ProjectStatusValue,
): Promise<AccessPreview> {
  const { permissions, memberIds } =
    await prepareProjectStatusChange(projectId);
  return previewAccessChanges(
    async (tx) => addProjectStatus(tx, projectId, status),
    { memberIds, permissions },
  );
}

export async function addProjectStatusEntry(
  projectId: string,
  status: ProjectStatusValue,
  approved: AccessApprovals = {},
) {
  const { permissions, memberIds } =
    await prepareProjectStatusChange(projectId);
  const { executions } = await commitWithAccessChanges(
    async (tx) => addProjectStatus(tx, projectId, status),
    {
      memberIds,
      permissions,
      approved: accessApprovalsSchema.parse(approved),
      origin: "project.status",
    },
  );
  revalidatePath(`/projects/${projectId}`);
  return { executions };
}

async function findStatusEntry(statusEntryId: string) {
  const entry = await db.query.projectStatus.findFirst({
    where: eq(projectStatus.id, statusEntryId),
  });
  if (entry === undefined) {
    throw new Error("Nie znaleziono wpisu statusu.");
  }
  return entry;
}

export async function previewDeleteProjectStatusEntry(
  statusEntryId: string,
): Promise<AccessPreview> {
  const entry = await findStatusEntry(statusEntryId);
  const { permissions, memberIds } = await prepareProjectStatusChange(
    entry.projectId,
  );
  return previewAccessChanges(
    async (tx) => deleteProjectStatusRecord(tx, statusEntryId),
    { memberIds, permissions },
  );
}

export async function deleteProjectStatusEntry(
  statusEntryId: string,
  approved: AccessApprovals = {},
) {
  const entry = await findStatusEntry(statusEntryId);
  const { permissions, memberIds } = await prepareProjectStatusChange(
    entry.projectId,
  );
  const { executions } = await commitWithAccessChanges(
    async (tx) => deleteProjectStatusRecord(tx, statusEntryId),
    {
      memberIds,
      permissions,
      approved: accessApprovalsSchema.parse(approved),
      origin: "project.status",
    },
  );
  revalidatePath(`/projects/${entry.projectId}`);
  return { executions };
}

async function prepareDeleteProject(projectId: string) {
  const currentMember = await getCurrentMember();
  if (currentMember === null) {
    throw new Error("Unauthorized");
  }
  const permissions = await getMemberPermissions(currentMember.id);
  if (!can(permissions, "projects", "write")) {
    throw new Error("Tylko zarząd może usuwać projekty.");
  }
  return {
    permissions,
    memberIds: await projectMemberIds(db, projectId),
    mutate: async (tx: Transaction) => deleteProjectRecord(tx, projectId),
  };
}

/** Access the project's members lose when it's deleted. */
export async function previewDeleteProject(
  projectId: string,
): Promise<AccessPreview> {
  const { permissions, memberIds, mutate } =
    await prepareDeleteProject(projectId);
  return previewAccessChanges(mutate, { memberIds, permissions });
}

export async function deleteProject(
  projectId: string,
  approved: AccessApprovals = {},
): Promise<CommittedWithRedirect> {
  const { permissions, memberIds, mutate } =
    await prepareDeleteProject(projectId);

  const { executions } = await commitWithAccessChanges(mutate, {
    memberIds,
    permissions,
    approved: accessApprovalsSchema.parse(approved),
    origin: "project.delete",
  });

  revalidatePath("/projects");
  return redirectUnlessResultsMatter("/projects", executions);
}

async function assertCanManageProject(projectId: string) {
  const currentMember = await getCurrentMember();
  if (currentMember === null) {
    throw new Error("Unauthorized");
  }
  const permissions = await getMemberPermissions(currentMember.id);
  if (!canManageProject(permissions, projectId)) {
    throw new Error("Brak uprawnień do zarządzania tym projektem.");
  }
  return permissions;
}

function emptyToNull(value: string | undefined): string | null {
  return value === undefined || value === "" ? null : value;
}
