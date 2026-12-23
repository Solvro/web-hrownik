import { asc, eq, inArray } from "drizzle-orm";

import { db } from "@/db";
import { projectRepository } from "@/db/schema/github";
import { project } from "@/db/schema/projects";
import { publicationTarget } from "@/db/schema/publishing";
import type { Actor } from "@/lib/actor";
import type { GithubOrgClient } from "@/lib/integrations/github";
import { getGithubOrgClient } from "@/lib/integrations/github";
import { OperationError } from "@/lib/operation-error";
import { assertCanManageProject } from "@/lib/projects/authorize";

import type { Repository } from "./github-files";
import {
  contentHash,
  findPublicationRecord,
  isStale,
  previewPublication,
  publish,
  requireGithubClient,
} from "./publications";
import type {
  PublicationPlan,
  PublicationPreview,
  PublicationRecord,
} from "./publications";
import { disclosed, renderTeamSection } from "./render";
import { loadTeamSection } from "./section-data";

export const TEAM_BLOCK = "hrownik-team-section";

type RepositoryRow = typeof projectRepository.$inferSelect;

export interface ReadmeRepository {
  id: string;
  fullName: string;
  preview: PublicationPreview;
  record: PublicationRecord | null;
  /** The team changed since it was last published. */
  stale: boolean;
}

const CONSENTED_ONLY_NOTE =
  "Projekt nie jest publiczny, a repozytorium jest, więc sekcja pokazuje tylko osoby, które zgodziły się na publikację.";

/** Unknown counts as public, so that nothing is shown by mistake. */
async function isPrivateRepository(
  { octokit }: GithubOrgClient,
  repository: Repository,
): Promise<boolean> {
  try {
    const { data } = await octokit.rest.repos.get(repository);
    return data.private;
  } catch (error) {
    console.warn("[publishing] repository visibility unknown", error);
    return false;
  }
}

async function teamContent(projectId: string, repositoryPrivate: boolean) {
  const section = await loadTeamSection(projectId, { repositoryPrivate });
  return {
    blocks: [{ name: TEAM_BLOCK, body: renderTeamSection(section) }],
    people: disclosed(section.teams.flatMap((entry) => entry.members)),
    notes: section.consentedOnly ? [CONSENTED_ONLY_NOTE] : [],
  };
}

function repositoryOf(row: RepositoryRow): Repository {
  const [owner, repo] = row.githubRepoFullName.split("/");
  return { owner, repo };
}

export async function planReadme(
  client: GithubOrgClient,
  row: RepositoryRow,
): Promise<PublicationPlan> {
  const repository = repositoryOf(row);
  const repositoryPrivate = await isPrivateRepository(client, repository);
  return {
    repository,
    repositoryPrivate,
    ...(await teamContent(row.projectId, repositoryPrivate)),
  };
}

/** Why HRownik can't write to the repository, or null when it can. */
export function unavailable(row: RepositoryRow, org: string): string | null {
  const [owner] = row.githubRepoFullName.split("/");
  if (owner.toLowerCase() !== org.toLowerCase()) {
    return `Repozytorium jest poza organizacją ${org}.`;
  }
  return row.githubStatus === "active"
    ? null
    : "Repozytorium jest zarchiwizowane, przeniesione albo usunięte.";
}

async function repositoriesOf(projectId: string) {
  return db.query.projectRepository.findMany({
    where: eq(projectRepository.projectId, projectId),
    orderBy: asc(projectRepository.githubRepoFullName),
  });
}

/** The project page's „README" card. */
export async function loadReadmeRepositories(
  actor: Actor,
  projectId: string,
): Promise<ReadmeRepository[]> {
  assertCanManageProject(actor, projectId);
  const [client, rows] = await Promise.all([
    requireGithubClient(),
    repositoriesOf(projectId),
  ]);
  return Promise.all(
    rows.map(async (row) => {
      const reason = unavailable(row, client.org);
      const record = await findPublicationRecord(row.githubRepoFullName);
      const plan = reason === null ? await planReadme(client, row) : null;
      const published = await teamContent(
        projectId,
        record?.repositoryPrivate ?? false,
      );
      return {
        id: row.id,
        fullName: row.githubRepoFullName,
        preview:
          plan === null
            ? { state: "error" as const, message: reason ?? "", notes: [] }
            : await previewPublication(client, plan),
        record,
        // Compared as last published, so no call to GitHub decides it.
        stale: isStale(record, published.blocks),
      };
    }),
  );
}

/** The plan of one repository, after checking the actor may publish to it. */
async function authorizedPlan(actor: Actor, projectRepositoryId: string) {
  const row = await db.query.projectRepository.findFirst({
    where: eq(projectRepository.id, projectRepositoryId),
  });
  if (row === undefined) {
    throw new OperationError("not_found", "Nie znaleziono repozytorium.");
  }
  assertCanManageProject(actor, row.projectId);
  const client = await requireGithubClient();
  const reason = unavailable(row, client.org);
  if (reason !== null) {
    throw new OperationError("invalid", reason);
  }
  return { client, plan: await planReadme(client, row) };
}

export async function previewReadme(
  actor: Actor,
  projectRepositoryId: string,
): Promise<PublicationPreview> {
  const { client, plan } = await authorizedPlan(actor, projectRepositoryId);
  return previewPublication(client, plan);
}

export async function publishReadme(
  actor: Actor,
  projectRepositoryId: string,
  fingerprint: string,
) {
  const { client, plan } = await authorizedPlan(actor, projectRepositoryId);
  return publish(client, plan, { fingerprint });
}

export async function setReadmeAutoUpdate(
  actor: Actor,
  projectId: string,
  enabled: boolean,
) {
  assertCanManageProject(actor, projectId);
  // `updatedAt` stays: this must not make an open project form stale.
  await db
    .update(project)
    .set({ readmeAutoUpdate: enabled })
    .where(eq(project.id, projectId));
  if (!enabled) {
    return;
  }
  // Switching it on asks to look again at files that had no markers.
  const rows = await repositoriesOf(projectId);
  await db
    .update(publicationTarget)
    .set({ skippedHash: null, skippedReason: null })
    .where(
      inArray(
        publicationTarget.repository,
        rows.map((row) => row.githubRepoFullName),
      ),
    );
}

/**
 * Brings the READMEs of projects with automatic updates up to date. Only
 * sections that differ from what was last published cost a GitHub call.
 */
export async function publishChangedReadmes(
  client?: GithubOrgClient,
): Promise<void> {
  const projects = await db.query.project.findMany({
    columns: { id: true },
    where: eq(project.readmeAutoUpdate, true),
  });
  if (projects.length === 0) {
    return;
  }
  const github = client ?? (await getGithubOrgClient());
  if (github === null) {
    return;
  }
  for (const { id } of projects) {
    for (const row of await repositoriesOf(id)) {
      if (unavailable(row, github.org) !== null) {
        continue;
      }
      try {
        const record = await findPublicationRecord(row.githubRepoFullName);
        if (record !== null) {
          const { blocks } = await teamContent(
            id,
            record.repositoryPrivate ?? false,
          );
          const hash = contentHash(blocks);
          if (record.contentHash === hash || record.skippedHash === hash) {
            continue;
          }
        }
        await publish(github, await planReadme(github, row), {
          skipWithoutMarkers: true,
        });
      } catch (error) {
        // Recorded on the target and shown on the project page.
        console.warn("[publishing] automatic update failed", error);
      }
    }
  }
}
