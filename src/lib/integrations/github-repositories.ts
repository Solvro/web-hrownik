import type { RepositoryEvent } from "@octokit/webhooks-types";
import { eq } from "drizzle-orm";

import { db } from "@/db";
import { projectRepository } from "@/db/schema/github";
import { env } from "@/env";

import { isGithubConfigured, listOrgRepos } from "./github";

export type RepositoryGithubStatus =
  (typeof projectRepository.$inferSelect)["githubStatus"];

export const listReposFailedMessage =
  "Nie udało się pobrać listy repozytoriów z GitHuba. Spróbuj ponownie za chwilę.";
export const notConfiguredMessage =
  "Integracja z GitHubem nie jest skonfigurowana.";
export const repoNotFoundMessage = "Nie znaleziono repozytorium na GitHubie.";

export interface RepositoryRef {
  id: number;
  full_name: string;
}

function isUniqueViolation(error: unknown): boolean {
  let current: unknown = error;
  while (typeof current === "object" && current !== null) {
    if ((current as { code?: unknown }).code === "23505") {
      return true;
    }
    current = (current as { cause?: unknown }).cause;
  }
  return false;
}

/**
 * Renames a linked repository row. A collision with another row (the unique
 * constraint on the full name) is logged and skipped instead of crashing.
 * Returns whether the name was changed.
 */
export async function updateFullName(
  rowId: string,
  fullName: string,
): Promise<boolean> {
  try {
    await db
      .update(projectRepository)
      .set({ githubRepoFullName: fullName })
      .where(eq(projectRepository.id, rowId));
    return true;
  } catch (error) {
    if (isUniqueViolation(error)) {
      console.warn(
        `Skipping rename of project repository ${rowId} to ${fullName}: name already used by another row.`,
      );
      return false;
    }
    throw error;
  }
}

/**
 * Finds the linked repository a webhook payload refers to. The numeric
 * GitHub id is authoritative (it survives renames and transfers); the full
 * name is only a fallback for rows whose id was never recorded ("0"), which
 * get their id filled in. Rows with a real id never match by name. Stale
 * names are repaired on the way.
 */
export async function resolveRepo(repository: RepositoryRef) {
  const githubRepoId = String(repository.id);

  const byId = await db.query.projectRepository.findFirst({
    where: eq(projectRepository.githubRepoId, githubRepoId),
  });
  if (byId !== undefined) {
    if (byId.githubRepoFullName === repository.full_name) {
      return byId;
    }
    const renamed = await updateFullName(byId.id, repository.full_name);
    return renamed
      ? { ...byId, githubRepoFullName: repository.full_name }
      : byId;
  }

  const byName = await db.query.projectRepository.findFirst({
    where: eq(projectRepository.githubRepoFullName, repository.full_name),
  });
  // A row with a real id belongs to a different repository (the name may
  // have been reused after a rename), so only "0" ids can be matched by name.
  if (byName?.githubRepoId !== "0") {
    return null;
  }
  await db
    .update(projectRepository)
    .set({ githubRepoId })
    .where(eq(projectRepository.id, byName.id));
  return { ...byName, githubRepoId };
}

export function ownerOf(fullName: string): string {
  return fullName.split("/")[0] ?? "";
}

export function isOutsideOrg(fullName: string, org?: string) {
  return (
    org !== undefined && ownerOf(fullName).toLowerCase() !== org.toLowerCase()
  );
}

/**
 * Maps a `repository` webhook action to the status the repository should
 * have afterwards, or `null` when the action doesn't change the status.
 */
export function statusForRepositoryAction(
  action: string,
  fullName: string,
  org: string | undefined,
  archived: boolean,
): RepositoryGithubStatus | null {
  switch (action) {
    case "deleted": {
      return "deleted";
    }
    case "archived": {
      return "archived";
    }
    case "unarchived": {
      return "active";
    }
    case "transferred": {
      if (isOutsideOrg(fullName, org)) {
        return "transferred";
      }
      return archived ? "archived" : "active";
    }
    default: {
      return null;
    }
  }
}

export async function handleRepositoryEvent(
  payload: Pick<RepositoryEvent, "action" | "repository">,
  org: string | undefined = env.GITHUB_ORG,
) {
  const repo = await resolveRepo(payload.repository);
  if (repo === null) {
    return;
  }

  // `resolveRepo` already applied renames/transfers (it matches by id);
  // only the status is left to update here.
  const status = statusForRepositoryAction(
    payload.action,
    payload.repository.full_name,
    org,
    payload.repository.archived,
  );
  if (status === null) {
    return;
  }
  await db
    .update(projectRepository)
    .set({ githubStatus: status, githubStatusChangedAt: new Date() })
    .where(eq(projectRepository.id, repo.id));
}

/**
 * Looks up the requested repositories in the organization's repository
 * list, for write paths that must record the real GitHub id. Throws a
 * Polish user-facing error when GitHub can't list them or one is missing.
 */
export async function requireOrgRepos(fullNames: string[]) {
  if (fullNames.length === 0) {
    return [];
  }
  if (!isGithubConfigured()) {
    throw new Error(notConfiguredMessage);
  }
  let orgRepos;
  try {
    orgRepos = await listOrgRepos();
  } catch (error) {
    // Already logged by listOrgRepos.
    throw new Error(listReposFailedMessage, { cause: error });
  }
  const byFullName = new Map(orgRepos.map((repo) => [repo.fullName, repo]));
  return fullNames.map((fullName) => {
    const repo = byFullName.get(fullName);
    if (repo === undefined) {
      throw new Error(repoNotFoundMessage);
    }
    return repo;
  });
}
