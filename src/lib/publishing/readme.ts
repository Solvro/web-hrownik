import { asc, eq } from "drizzle-orm";

import { db } from "@/db";
import { projectRepository } from "@/db/schema/github";
import { project } from "@/db/schema/projects";
import type { Actor } from "@/lib/actor";
import type { GithubOrgClient } from "@/lib/integrations/github";
import { getGithubOrgClient } from "@/lib/integrations/github";
import { OperationError } from "@/lib/operation-error";
import { assertCanManageProject } from "@/lib/projects/authorize";

import type { MarkdownBlock } from "./markers";
import {
  contentHash,
  findPublicationRecord,
  fullName,
  previewPublication,
  publish,
  requireGithubClient,
} from "./publications";
import type {
  PublicationPlan,
  PublicationPreview,
  PublicationRecord,
} from "./publications";
import { renderTeamSection } from "./render";
import { loadTeamSection } from "./section-data";

export const TEAM_BLOCK = "hrownik-team-section";

type RepositoryRow = typeof projectRepository.$inferSelect;

export interface ReadmeRepository {
  id: string;
  fullName: string;
  preview: PublicationPreview;
  record: PublicationRecord | null;
}

async function teamBlocks(projectId: string): Promise<MarkdownBlock[]> {
  return [
    {
      name: TEAM_BLOCK,
      body: renderTeamSection(await loadTeamSection(projectId)),
    },
  ];
}

/** Why HRownik can't write to the repository, or null when it can. */
function unavailable(row: RepositoryRow, org: string): string | null {
  const [owner] = row.githubRepoFullName.split("/");
  if (owner.toLowerCase() !== org.toLowerCase()) {
    return `Repozytorium jest poza organizacją ${org}.`;
  }
  return row.githubStatus === "active"
    ? null
    : "Repozytorium jest zarchiwizowane, przeniesione albo usunięte.";
}

function planFor(row: RepositoryRow, blocks: MarkdownBlock[]): PublicationPlan {
  const [owner, repo] = row.githubRepoFullName.split("/");
  return { repository: { owner, repo }, blocks, notes: [] };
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
  const [client, rows, blocks] = await Promise.all([
    requireGithubClient(),
    repositoriesOf(projectId),
    teamBlocks(projectId),
  ]);
  return Promise.all(
    rows.map(async (row) => {
      const reason = unavailable(row, client.org);
      return {
        id: row.id,
        fullName: row.githubRepoFullName,
        preview:
          reason === null
            ? await previewPublication(client, planFor(row, blocks))
            : { state: "error" as const, message: reason, notes: [] },
        record: await findPublicationRecord(row.githubRepoFullName),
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
  return { client, plan: planFor(row, await teamBlocks(row.projectId)) };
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
    const blocks = await teamBlocks(id);
    const hash = contentHash(blocks);
    for (const row of await repositoriesOf(id)) {
      const plan = planFor(row, blocks);
      const record = await findPublicationRecord(fullName(plan.repository));
      if (
        unavailable(row, github.org) !== null ||
        record?.contentHash === hash
      ) {
        continue;
      }
      try {
        await publish(github, plan, { skipWithoutMarkers: true });
      } catch (error) {
        // Recorded on the target and shown on the project page.
        console.warn("[publishing] automatic update failed", error);
      }
    }
  }
}
