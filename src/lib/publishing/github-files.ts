import { RequestError } from "@octokit/request-error";
import type { Octokit } from "@octokit/rest";

import { GithubRateLimitError } from "@/lib/integrations/github-rate-limit";

const TOO_LARGE_MESSAGE =
  "Tego pliku nie da się bezpiecznie edytować (jest za duży albo nie jest w UTF-8).";

export const PUBLISH_BRANCH = "hrownik/team-section";
export const COMMIT_MESSAGE = "docs: update team section [hrownik]";

/** A problem with the file or repository, explained in Polish. */
export class PublicationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PublicationError";
  }
}

// A type, not an interface: it is spread into Octokit parameters.
export type Repository = Record<"owner" | "repo", string>;

export class MissingFileError extends PublicationError {}

export interface TextFile {
  path: string;
  sha: string;
  content: string;
}

export type PublishOutcome =
  | { status: "unchanged" }
  | { status: "committed"; commitSha: string; url: string | null }
  | {
      status: "pull_request";
      commitSha: string | null;
      url: string;
      number: number;
    };

function hasStatus(error: unknown, ...statuses: number[]): boolean {
  return error instanceof RequestError && statuses.includes(error.status);
}

/** The repository's README, or the file at `path`; null when there is none. */
export async function readTextFile(
  octokit: Octokit,
  repository: Repository,
  path?: string,
  ref?: string,
): Promise<TextFile | null> {
  let data;
  try {
    ({ data } =
      path === undefined
        ? await octokit.rest.repos.getReadme({ ...repository, ref })
        : await octokit.rest.repos.getContent({ ...repository, path, ref }));
  } catch (error) {
    if (hasStatus(error, 404)) {
      return null;
    }
    throw error;
  }
  if (Array.isArray(data) || data.type !== "file") {
    return null;
  }
  const bytes = Buffer.from(data.content, "base64");
  const content = bytes.toString("utf8");
  // Rewriting a huge or differently encoded file would corrupt it.
  if (data.encoding !== "base64" || !Buffer.from(content).equals(bytes)) {
    throw new PublicationError(TOO_LARGE_MESSAGE);
  }
  return { path: data.path, sha: data.sha, content };
}

async function writeFile(
  octokit: Octokit,
  repository: Repository,
  path: string,
  content: string,
  sha: string | undefined,
  branch?: string,
) {
  const { data } = await octokit.rest.repos.createOrUpdateFileContents({
    ...repository,
    path,
    sha,
    branch,
    message: COMMIT_MESSAGE,
    content: Buffer.from(content).toString("base64"),
  });
  return {
    commitSha: data.commit.sha ?? "",
    url: data.commit.html_url ?? null,
  };
}

function isProtectedBranch(error: unknown): boolean {
  return (
    hasStatus(error, 403, 409, 422) &&
    /protected branch|rule violation|through a pull request|required status check|approving review/i.test(
      (error as Error).message,
    )
  );
}

export async function findPublicationPullRequest(
  octokit: Octokit,
  repository: Repository,
) {
  const { data } = await octokit.rest.pulls.list({
    ...repository,
    head: `${repository.owner}:${PUBLISH_BRANCH}`,
    state: "open",
  });
  return data.at(0);
}

async function openPullRequest(
  octokit: Octokit,
  repository: Repository,
  base: string,
) {
  const { data } = await octokit.rest.pulls.create({
    ...repository,
    base,
    head: PUBLISH_BRANCH,
    title: COMMIT_MESSAGE,
    body: "Aktualizacja z HRownika. Domyślna gałąź nie przyjmuje zmian bez pull requesta.",
  });
  return data;
}

/** Commits to HRownik's own branch and keeps one pull request open from it. */
async function publishThroughPullRequest(
  octokit: Octokit,
  repository: Repository,
  path: string,
  next: string,
): Promise<PublishOutcome> {
  const { data: details } = await octokit.rest.repos.get(repository);
  const base = details.default_branch;
  const open = await findPublicationPullRequest(octokit, repository);
  if (open === undefined) {
    // Start again from the default branch: an old pull request was merged or
    // closed. (Resetting under an open one would close it.)
    const { data: head } = await octokit.rest.git.getRef({
      ...repository,
      ref: `heads/${base}`,
    });
    const { sha } = head.object;
    try {
      await octokit.rest.git.createRef({
        ...repository,
        ref: `refs/heads/${PUBLISH_BRANCH}`,
        sha,
      });
    } catch (error) {
      if (!hasStatus(error, 422)) {
        throw error;
      }
      await octokit.rest.git.updateRef({
        ...repository,
        ref: `heads/${PUBLISH_BRANCH}`,
        sha,
        force: true,
      });
    }
  }
  const onBranch = await readTextFile(
    octokit,
    repository,
    path,
    PUBLISH_BRANCH,
  );
  const written =
    onBranch?.content === next
      ? null
      : await writeFile(
          octokit,
          repository,
          path,
          next,
          onBranch?.sha,
          PUBLISH_BRANCH,
        );
  const pull = open ?? (await openPullRequest(octokit, repository, base));
  return {
    status: "pull_request",
    commitSha: written?.commitSha ?? null,
    url: pull.html_url,
    number: pull.number,
  };
}

async function publishOnce(
  octokit: Octokit,
  repository: Repository,
  path: string | undefined,
  transform: (file: TextFile) => string,
): Promise<PublishOutcome> {
  const file = await readTextFile(octokit, repository, path);
  if (file === null) {
    throw new MissingFileError("W repozytorium nie ma pliku do aktualizacji.");
  }
  const next = transform(file);
  if (next === file.content) {
    return { status: "unchanged" };
  }
  try {
    return {
      status: "committed",
      ...(await writeFile(octokit, repository, file.path, next, file.sha)),
    };
  } catch (error) {
    if (!isProtectedBranch(error)) {
      throw error;
    }
    return publishThroughPullRequest(octokit, repository, file.path, next);
  }
}

/**
 * Writes `transform(file)` to the default branch, or to a pull request when it
 * is protected. A file that changed in the meantime is read again once.
 */
export async function publishFile(
  octokit: Octokit,
  repository: Repository,
  path: string | undefined,
  transform: (file: TextFile) => string,
): Promise<PublishOutcome> {
  try {
    return await publishOnce(octokit, repository, path, transform);
  } catch (error) {
    if (!hasStatus(error, 409)) {
      throw error;
    }
    return publishOnce(octokit, repository, path, transform);
  }
}

export function describeGithubError(error: unknown): string {
  if (error instanceof PublicationError) {
    return error.message;
  }
  if (error instanceof GithubRateLimitError) {
    return "GitHub ogranicza liczbę zapytań. Spróbuj ponownie za kilka minut.";
  }
  // Also a 403, but no permission would help.
  if (hasStatus(error, 403) && /too[_ ]large/i.test((error as Error).message)) {
    return TOO_LARGE_MESSAGE;
  }
  if (hasStatus(error, 403)) {
    return "HRownik nie ma uprawnień do zapisu w tym repozytorium. Aplikacja GitHub potrzebuje uprawnień Contents i Pull requests (zapis).";
  }
  if (hasStatus(error, 404)) {
    return "Nie znaleziono repozytorium albo aplikacja GitHub nie ma do niego dostępu.";
  }
  return "GitHub odrzucił zmianę. Spróbuj ponownie później.";
}
