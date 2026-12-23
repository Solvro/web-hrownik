import { eq } from "drizzle-orm";

import { db } from "@/db";
import { projectRepository } from "@/db/schema/github";
import { project, projectStatus } from "@/db/schema/projects";
import type { PreparedChange } from "@/lib/access/prepared-change";
import type { Actor } from "@/lib/actor";
import { assertActorCan } from "@/lib/actor";
import { repositorySelectionId } from "@/lib/github-repository-id";
import { requireOrgProject } from "@/lib/integrations/github-projects";
import {
  assertRepositoriesUnlinked,
  requireOrgRepos,
} from "@/lib/integrations/github-repositories";
import { OperationError } from "@/lib/operation-error";
import { can } from "@/lib/permissions";
import type {
  ProjectDetailsValues,
  ProjectFormValues,
} from "@/lib/schemas/projects";
import {
  projectDetailsSchema,
  projectFormSchema,
} from "@/lib/schemas/projects";

import { assertCanManageProject } from "./authorize";
import type {
  ProjectRepositoryChange,
  ProjectRow,
  ProjectStatusValue,
} from "./mutations";
import {
  addProjectStatus,
  deleteProjectRecord,
  deleteProjectStatusRecord,
  insertProjectRecord,
  projectFormMemberIds,
  projectMemberIds,
  updateProjectDetails,
  updateProjectRecord,
} from "./mutations";

function assertCanWriteProjects(actor: Actor, deniedMessage: string) {
  assertActorCan(actor, "projects", "write", deniedMessage);
}

export async function prepareCreateProject(
  actor: Actor,
  input: ProjectFormValues,
): Promise<PreparedChange<{ project: ProjectRow; repositoryCount: number }>> {
  assertCanWriteProjects(actor, "Tylko zarząd może tworzyć projekty.");
  const values = projectFormSchema.parse(input);

  // Resolve GitHub ids before creating anything, so a GitHub outage doesn't
  // leave a half-created project behind.
  const repositories = await requireOrgRepos(values.repositoryIds);
  await assertRepositoriesUnlinked(repositories);
  const githubProject = await resolveGithubProject(values.githubProjectId, "");

  return {
    actor,
    origin: "project.create",
    mutate: async (tx) => ({
      project: await insertProjectRecord(
        tx,
        values,
        repositories,
        githubProject,
      ),
      repositoryCount: repositories.length,
    }),
  };
}

/**
 * Saves the whole project form, including project roles and repository links.
 * Returns how many repositories were newly linked.
 */
export async function prepareUpdateProject(
  actor: Actor,
  projectId: string,
  input: ProjectFormValues,
): Promise<PreparedChange<number>> {
  assertCanManageProject(actor, projectId);
  const values = projectFormSchema.parse(input);
  const memberIds = await projectFormMemberIds(db, projectId, values);
  const repositories = await resolveProjectRepositories(
    projectId,
    values.repositoryIds,
  );
  const current = await db.query.project.findFirst({
    where: eq(project.id, projectId),
    columns: { githubProjectNodeId: true },
  });
  const githubProject = await resolveGithubProject(
    values.githubProjectId,
    current?.githubProjectNodeId ?? "",
  );
  return {
    actor,
    origin: "project.update",
    memberIds,
    mutate: async (tx) =>
      updateProjectRecord(
        tx,
        projectId,
        values,
        repositories,
        can(actor.permissions, "projects", "write"),
        githubProject,
      ),
  };
}

/**
 * Changes only the given details. Project roles, teams and repositories stay
 * as they are.
 */
export async function prepareUpdateProjectDetails(
  actor: Actor,
  projectId: string,
  input: Partial<ProjectDetailsValues>,
): Promise<PreparedChange<{ before: ProjectRow; after: ProjectRow }>> {
  assertCanManageProject(actor, projectId);
  const values = projectDetailsSchema.partial().parse(input);
  return {
    actor,
    origin: "project.update",
    memberIds: await projectMemberIds(db, projectId),
    mutate: async (tx) =>
      updateProjectDetails(
        tx,
        projectId,
        values,
        can(actor.permissions, "projects", "write"),
      ),
  };
}

/**
 * GitHub is asked only when the selection changes, so saving other fields
 * works while it's unreachable.
 */
async function resolveGithubProject(
  selected: string | undefined,
  currentNodeId: string,
) {
  if (selected === undefined || selected === currentNodeId) {
    return;
  }
  return selected === "" ? null : requireOrgProject(selected);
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
  await assertRepositoriesUnlinked(matched);

  return {
    removedIds: current
      .filter((repo) => !wanted.has(repositorySelectionId(repo)))
      .map((repo) => repo.id),
    added: matched.map((repo) => ({ fullName: repo.fullName, id: repo.id })),
  };
}

export async function prepareAddProjectStatus(
  actor: Actor,
  projectId: string,
  status: ProjectStatusValue,
): Promise<PreparedChange<void>> {
  assertCanManageProject(actor, projectId);
  return {
    actor,
    origin: "project.status",
    memberIds: await projectMemberIds(db, projectId),
    mutate: async (tx) => addProjectStatus(tx, projectId, status),
  };
}

export async function prepareDeleteProjectStatus(
  actor: Actor,
  statusEntryId: string,
): Promise<PreparedChange<void>> {
  const entry = await db.query.projectStatus.findFirst({
    where: eq(projectStatus.id, statusEntryId),
  });
  if (entry === undefined) {
    throw new OperationError("not_found", "Nie znaleziono wpisu statusu.");
  }
  assertCanManageProject(actor, entry.projectId);
  return {
    actor,
    origin: "project.status",
    memberIds: await projectMemberIds(db, entry.projectId),
    mutate: async (tx) => deleteProjectStatusRecord(tx, statusEntryId),
  };
}

export async function prepareDeleteProject(
  actor: Actor,
  projectId: string,
): Promise<PreparedChange<void>> {
  assertCanWriteProjects(actor, "Tylko zarząd może usuwać projekty.");
  return {
    actor,
    origin: "project.delete",
    memberIds: await projectMemberIds(db, projectId),
    mutate: async (tx) => deleteProjectRecord(tx, projectId),
  };
}
