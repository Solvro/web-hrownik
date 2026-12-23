import { eq } from "drizzle-orm";
import { createHash } from "node:crypto";

import { db } from "@/db";
import { publicationTarget } from "@/db/schema/publishing";
import type { PublishedPerson } from "@/db/schema/publishing";
import type { GithubOrgClient } from "@/lib/integrations/github";
import { getGithubOrgClient } from "@/lib/integrations/github";
import { OperationError } from "@/lib/operation-error";

import { diffLines } from "./diff";
import type { DiffLine } from "./diff";
import {
  MissingFileError,
  PublicationError,
  describeGithubError,
  findPublicationPullRequest,
  publishFile,
  readTextFile,
} from "./github-files";
import type { PublishOutcome, Repository, TextFile } from "./github-files";
import { replaceBlocks } from "./markers";
import type { MarkdownBlock } from "./markers";
import { mergePublished } from "./render";

export const STALE_PUBLICATION_MESSAGE =
  "Treść zmieniła się od czasu podglądu. Sprawdź podgląd jeszcze raz.";

/** What to write where. */
export interface PublicationPlan {
  repository: Repository;
  /** Omit for the repository's README. */
  path?: string;
  blocks: MarkdownBlock[];
  /** Things the person publishing should know. */
  notes: string[];
  /** Who the blocks show. */
  people: PublishedPerson[];
  repositoryPrivate: boolean;
}

export type PublicationPreview =
  | {
      state: "changes";
      path: string;
      diff: DiffLine[];
      fingerprint: string;
      notes: string[];
    }
  | { state: "unchanged"; path: string; notes: string[] }
  | {
      state: "no_markers" | "invalid" | "error";
      message: string;
      notes: string[];
    };

export type PublicationRecord = typeof publicationTarget.$inferSelect;

export const REMOVAL_WAITING_MESSAGE =
  "Usunięcie danych czeka na zmergowanie pull requesta.";

/** Whether the blocks differ from what was last published. */
export function isStale(
  record: PublicationRecord | null,
  blocks: readonly MarkdownBlock[],
): boolean {
  return (
    typeof record?.contentHash === "string" &&
    record.contentHash !== contentHash(blocks)
  );
}

export function fullName({ owner, repo }: Repository): string {
  return `${owner}/${repo}`;
}

function hash(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

export function contentHash(blocks: readonly MarkdownBlock[]): string {
  return hash(JSON.stringify(blocks));
}

export async function requireGithubClient(): Promise<GithubOrgClient> {
  const client = await getGithubOrgClient();
  if (client === null) {
    throw new OperationError(
      "invalid",
      "Integracja z GitHubem nie jest skonfigurowana.",
    );
  }
  return client;
}

export async function findPublicationRecord(
  repository: string,
): Promise<PublicationRecord | null> {
  const row = await db.query.publicationTarget.findFirst({
    where: eq(publicationTarget.repository, repository),
  });
  return row ?? null;
}

/** `touch` marks the time shown as the last update. */
export async function saveRecord(
  repository: string,
  values: Partial<typeof publicationTarget.$inferInsert>,
  { touch = true }: { touch?: boolean } = {},
) {
  const set = touch ? { ...values, updatedAt: new Date() } : values;
  await db
    .insert(publicationTarget)
    .values({ repository, ...set })
    .onConflictDoUpdate({ target: publicationTarget.repository, set });
}

/** Reads the file and says what publishing would do; writes nothing. */
export async function previewPublication(
  { octokit }: GithubOrgClient,
  { repository, path, blocks, notes }: PublicationPlan,
): Promise<PublicationPreview> {
  try {
    const file = await readTextFile(octokit, repository, path);
    if (file === null) {
      return {
        state: "no_markers",
        message:
          path === undefined
            ? "Repozytorium nie ma pliku README."
            : `W repozytorium nie ma pliku ${path}.`,
        notes,
      };
    }
    const result = replaceBlocks(file.content, blocks);
    if (result.state !== "ok") {
      return result.state === "no_markers"
        ? {
            state: "no_markers",
            message: `W pliku ${file.path} nie ma znaczników.`,
            notes,
          }
        : { state: "invalid", message: result.problem, notes };
    }
    return result.content === file.content
      ? { state: "unchanged", path: file.path, notes }
      : {
          state: "changes",
          path: file.path,
          diff: diffLines(file.content, result.content),
          fingerprint: hash(result.content),
          notes,
        };
  } catch (error) {
    console.warn("[publishing] preview failed", fullName(repository), error);
    return { state: "error", message: describeGithubError(error), notes };
  }
}

class NoMarkersError extends PublicationError {}

function nextContent(
  file: TextFile,
  blocks: readonly MarkdownBlock[],
  fingerprint: string | undefined,
): string {
  const result = replaceBlocks(file.content, blocks);
  if (result.state === "no_markers") {
    throw new NoMarkersError(`W pliku ${file.path} nie ma znaczników.`);
  }
  if (result.state === "invalid") {
    throw new PublicationError(result.problem);
  }
  if (
    fingerprint !== undefined &&
    result.content !== file.content &&
    hash(result.content) !== fingerprint
  ) {
    throw new PublicationError(STALE_PUBLICATION_MESSAGE);
  }
  return result.content;
}

/** The default branch already has this content, so a waiting change is moot. */
async function closeStalePullRequest(
  client: GithubOrgClient,
  repository: Repository,
) {
  const open = await findPublicationPullRequest(client.octokit, repository);
  if (open !== undefined) {
    await client.octokit.rest.pulls.update({
      ...repository,
      pull_number: open.number,
      state: "closed",
    });
  }
}

/**
 * Publishes and records the result. A file without markers is left alone and
 * gives null when `skipWithoutMarkers`, remembering the attempt; any other
 * failure is recorded and thrown as a refusal.
 */
export async function publish(
  client: GithubOrgClient,
  plan: PublicationPlan,
  options: {
    fingerprint?: string;
    skipWithoutMarkers?: boolean;
    /** Takes personal data out of the file. */
    removal?: boolean;
  } = {},
): Promise<PublishOutcome | null> {
  const { repository, path, blocks, people, repositoryPrivate } = plan;
  const name = fullName(repository);
  const previous = await findPublicationRecord(name);
  let outcome: PublishOutcome;
  try {
    outcome = await publishFile(client.octokit, repository, path, (file) =>
      nextContent(file, blocks, options.fingerprint),
    );
    // Only a repository known to have one is asked about it.
    if (
      outcome.status === "unchanged" &&
      typeof previous?.pullRequestNumber === "number"
    ) {
      await closeStalePullRequest(client, repository);
    }
  } catch (error) {
    if (
      options.skipWithoutMarkers === true &&
      (error instanceof NoMarkersError || error instanceof MissingFileError)
    ) {
      await saveRecord(
        name,
        {
          repositoryPrivate,
          skippedHash: contentHash(blocks),
          skippedReason: error.message,
        },
        { touch: false },
      );
      return null;
    }
    console.warn("[publishing] publish failed", name, error);
    const message = describeGithubError(error);
    // Nothing is wrong with the target when the preview was merely old.
    if (message !== STALE_PUBLICATION_MESSAGE) {
      await saveRecord(name, { lastError: message });
    }
    throw new OperationError("invalid", message);
  }

  const waiting = outcome.status === "pull_request";
  await saveRecord(name, {
    contentHash: contentHash(blocks),
    repositoryPrivate,
    lastError: null,
    skippedHash: null,
    skippedReason: null,
    // Until the pull request is merged, the old names are still there too.
    published: waiting
      ? mergePublished(previous?.published ?? [], people)
      : people,
    ...(!waiting && { removalProblem: null, pullRequestNumber: null }),
    ...(waiting &&
      options.removal === true && {
        removalProblem: REMOVAL_WAITING_MESSAGE,
      }),
    ...(outcome.status === "committed" && {
      lastCommitSha: outcome.commitSha,
      lastUrl: outcome.url,
    }),
    ...(outcome.status === "pull_request" && {
      lastUrl: outcome.url,
      pullRequestNumber: outcome.number,
      ...(outcome.commitSha !== null && { lastCommitSha: outcome.commitSha }),
    }),
  });
  return outcome;
}
