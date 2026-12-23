import { asc, eq, inArray, isNotNull } from "drizzle-orm";

import { db } from "@/db";
import { projectRepository } from "@/db/schema/github";
import { member } from "@/db/schema/members";
import { publicationTarget } from "@/db/schema/publishing";
import type { PublishedPerson } from "@/db/schema/publishing";
import type { GithubOrgClient } from "@/lib/integrations/github";
import { getGithubOrgClient } from "@/lib/integrations/github";

import { ORG_PROFILES, planOrgProfile } from "./org-profile";
import { publish, saveRecord } from "./publications";
import type { PublicationPlan, PublicationRecord } from "./publications";
import { planReadme, unavailable } from "./readme";

/**
 * What a file shows about people who have since withdrawn their consent, left
 * the club or been deleted.
 */
async function withdrawn(
  published: readonly PublishedPerson[],
): Promise<PublishedPerson[]> {
  if (published.length === 0) {
    return [];
  }
  const rows = await db.query.member.findMany({
    columns: { id: true, status: true, showOnWebsite: true },
    where: inArray(
      member.id,
      published.map((person) => person.memberId),
    ),
  });
  const members = new Map(rows.map((row) => [row.id, row]));
  return published.filter((person) => {
    const row = members.get(person.memberId);
    const left = row === undefined || row.status === "inactive";
    return left || (person.name && !row.showOnWebsite);
  });
}

function dropsSomething(
  affected: readonly PublishedPerson[],
  next: readonly PublishedPerson[],
): boolean {
  return affected.some((before) => {
    const after = next.find((person) => person.memberId === before.memberId);
    return (
      (before.name && after?.name !== true) ||
      (before.login !== null && after?.login !== before.login)
    );
  });
}

/** Null when HRownik can no longer write there. */
async function planTarget(
  client: GithubOrgClient,
  repository: string,
): Promise<PublicationPlan | null> {
  const profile = ORG_PROFILES.find(
    ({ repo }) => `${client.org}/${repo}` === repository,
  );
  if (profile !== undefined) {
    return planOrgProfile(client, profile.key);
  }
  const row = await db.query.projectRepository.findFirst({
    where: eq(projectRepository.githubRepoFullName, repository),
  });
  return row === undefined || unavailable(row, client.org) !== null
    ? null
    : planReadme(client, row);
}

async function removeFrom(
  client: GithubOrgClient,
  record: PublicationRecord,
): Promise<void> {
  const affected = await withdrawn(record.published);
  if (affected.length === 0) {
    if (record.removalProblem !== null) {
      await saveRecord(
        record.repository,
        { removalProblem: null },
        { touch: false },
      );
    }
    return;
  }
  const failed = async (reason: string) =>
    saveRecord(
      record.repository,
      { removalProblem: `Nie udało się usunąć danych z pliku. ${reason}` },
      { touch: false },
    );
  try {
    const plan = await planTarget(client, record.repository);
    if (plan === null) {
      await failed("HRownik nie może już tam pisać, usuń je ręcznie.");
    } else if (dropsSomething(affected, plan.people)) {
      await publish(client, plan, { removal: true });
    }
  } catch (error) {
    console.warn("[publishing] removal failed", record.repository, error);
    await failed(
      error instanceof Error && error.name === "OperationError"
        ? error.message
        : "Spróbujemy ponownie przy następnej zmianie.",
    );
  }
}

/** Shown to the board, apart from the targets that have their own card. */
export async function loadRemovalFailures(except: readonly string[]) {
  const records = await db.query.publicationTarget.findMany({
    columns: { repository: true, removalProblem: true },
    orderBy: asc(publicationTarget.repository),
    where: isNotNull(publicationTarget.removalProblem),
  });
  return records.filter((record) => !except.includes(record.repository));
}

/**
 * Withdrawing consent removes personal data, so published files are updated
 * even with automatic updates off.
 */
export async function removeWithdrawnData(
  client?: GithubOrgClient,
): Promise<void> {
  const records = await db.query.publicationTarget.findMany();
  const shown = records.filter((record) => record.published.length > 0);
  if (shown.length === 0) {
    return;
  }
  const github = client ?? (await getGithubOrgClient());
  if (github === null) {
    return;
  }
  for (const record of shown) {
    await removeFrom(github, record);
  }
}
