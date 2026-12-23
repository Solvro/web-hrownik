import { and, eq, inArray, isNull, lt, ne, or } from "drizzle-orm";

import { db } from "@/db";
import { member } from "@/db/schema/members";
import { project, projectClosing } from "@/db/schema/projects";
import { env } from "@/env";
import {
  getGithubOrgClient,
  isGithubConfigured,
} from "@/lib/integrations/github";
import { listOrgProjects } from "@/lib/integrations/github-projects";
import { getMemberPermissions } from "@/lib/permissions";

import { projectMemberIds } from "./mutations";

/** A claim older than this belongs to a request that died. */
const CLAIM_TTL_MS = 10 * 60 * 1000;

export function isReportTaskConfigured(): boolean {
  return env.GITHUB_REPORTS_REPOSITORY !== undefined && isGithubConfigured();
}

async function leaderLogins(projectId: string): Promise<string[]> {
  const candidates = await projectMemberIds(db, projectId);
  const leaderIds: string[] = [];
  for (const memberId of candidates) {
    const { leadProjectIds } = await getMemberPermissions(memberId);
    if (leadProjectIds.includes(projectId)) {
      leaderIds.push(memberId);
    }
  }
  if (leaderIds.length === 0) {
    return [];
  }
  const rows = await db.query.member.findMany({
    where: inArray(member.id, leaderIds),
    columns: { githubUsername: true },
  });
  // GitHub takes at most ten assignees.
  return rows.flatMap((row) => row.githubUsername ?? []).slice(0, 10);
}

function marker(projectId: string): string {
  return `<!-- hrownik-project-report:${projectId} -->`;
}

function issueBody(projectId: string, slug: string): string {
  return [
    "Projekt został zakończony. Kroki do wykonania:",
    "",
    "1. Utwórz dokument sprawozdania w katalogu projektu na Dysku Google.",
    "2. Wklej link do dokumentu w HRowniku.",
    "3. Uzupełnij sprawozdanie.",
    "4. Przekaż sprawozdanie do akceptacji zarządu.",
    "",
    `Postęp: ${env.NEXT_PUBLIC_APP_URL}/projects/${slug}`,
    "",
    marker(projectId),
  ].join("\n");
}

async function requireClient() {
  const client = await getGithubOrgClient();
  const repository = env.GITHUB_REPORTS_REPOSITORY;
  if (client === null || repository === undefined) {
    throw new Error("GitHub report tasks are not configured");
  }
  const [owner, repo] = repository.split("/");
  return { octokit: client.octokit, owner, repo };
}

interface Issue {
  html_url: string;
  node_id: string;
}

async function createIssue(
  projectRow: { id: string; name: string; slug: string },
  startedAt: Date,
): Promise<{ issue: Issue; notice: string | null }> {
  const { octokit, owner, repo } = await requireClient();
  // An earlier attempt may have created it without us learning about it.
  const recent = await octokit.paginate(octokit.rest.issues.listForRepo, {
    owner,
    repo,
    state: "all",
    since: startedAt.toISOString(),
    per_page: 100,
  });
  const found = recent.find(
    (issue) => issue.body?.includes(marker(projectRow.id)) === true,
  );
  if (found !== undefined) {
    return { issue: found, notice: null };
  }

  const assignees = await leaderLogins(projectRow.id);
  const request = {
    owner,
    repo,
    title: `Wypełnij sprawozdanie projektu ${projectRow.name}`,
    body: issueBody(projectRow.id, projectRow.slug),
  };
  if (assignees.length > 0) {
    try {
      const { data } = await octokit.rest.issues.create({
        ...request,
        assignees,
      });
      return { issue: data, notice: null };
    } catch (error) {
      // 422: a stored login no longer exists. The task matters more.
      if ((error as { status?: number }).status !== 422) {
        throw error;
      }
    }
  }
  const { data } = await octokit.rest.issues.create(request);
  return {
    issue: data,
    notice:
      "Zadanie nie ma przypisanych osób: sprawdź konta GitHub liderów projektu.",
  };
}

/** Adds the issue to the configured GitHub Project; returns what failed. */
async function addToBoard(issue: Issue): Promise<string | null> {
  const number = env.GITHUB_REPORTS_PROJECT_NUMBER;
  if (number === undefined) {
    return null;
  }
  const failure =
    "Zadanie utworzone, ale nie udało się dodać go do tablicy na GitHubie.";
  try {
    const listed = await listOrgProjects();
    const board =
      listed.status === "ok"
        ? listed.projects.find((entry) => entry.number === number)
        : undefined;
    if (board === undefined) {
      return failure;
    }
    const { octokit } = await requireClient();
    await octokit.graphql(
      `mutation($projectId: ID!, $contentId: ID!) {
        addProjectV2ItemById(input: { projectId: $projectId, contentId: $contentId }) {
          item { id }
        }
      }`,
      { projectId: board.nodeId, contentId: issue.node_id },
    );
    return null;
  } catch (error) {
    console.warn("Failed to add the report task to the GitHub Project:", error);
    return failure;
  }
}

/**
 * Creates the report task unless it already exists or is being created. A
 * GitHub failure is stored for the project page instead of thrown, so it
 * never blocks what the caller was doing.
 */
export async function createReportTask(projectId: string): Promise<void> {
  if (!isReportTaskConfigured()) {
    return;
  }
  const claimed = await db
    .update(projectClosing)
    .set({ githubIssueClaimedAt: new Date() })
    .where(
      and(
        eq(projectClosing.projectId, projectId),
        isNull(projectClosing.githubIssueUrl),
        // An accepted report needs no task.
        or(
          isNull(projectClosing.review),
          ne(projectClosing.review, "accepted"),
        ),
        or(
          isNull(projectClosing.githubIssueClaimedAt),
          lt(
            projectClosing.githubIssueClaimedAt,
            new Date(Date.now() - CLAIM_TTL_MS),
          ),
        ),
      ),
    )
    .returning({ startedAt: projectClosing.startedAt });
  const closing = claimed.at(0);
  if (closing === undefined) {
    return;
  }
  const projectRow = await db.query.project.findFirst({
    where: eq(project.id, projectId),
    columns: { id: true, name: true, slug: true },
  });
  if (projectRow === undefined) {
    return;
  }

  const where = eq(projectClosing.projectId, projectId);
  try {
    const { issue, notice } = await createIssue(projectRow, closing.startedAt);
    // Stored before anything else can fail.
    await db
      .update(projectClosing)
      .set({ githubIssueUrl: issue.html_url, githubNotice: notice })
      .where(where);
    const boardNotice = await addToBoard(issue);
    if (boardNotice !== null) {
      await db
        .update(projectClosing)
        .set({ githubNotice: boardNotice })
        .where(where);
    }
  } catch (error) {
    console.warn("Failed to create the report task:", error);
    await db
      .update(projectClosing)
      .set({
        githubIssueClaimedAt: null,
        githubNotice:
          "Nie udało się utworzyć zadania na GitHubie. Spróbuj ponownie.",
      })
      .where(where);
  }
}

/** Closes the task of an accepted report; a failure is stored for a retry. */
export async function closeReportTask(projectId: string): Promise<void> {
  const where = eq(projectClosing.projectId, projectId);
  const closing = await db.query.projectClosing.findFirst({ where });
  const match = /github\.com\/([^/]+)\/([^/]+)\/issues\/(\d+)/u.exec(
    closing?.githubIssueUrl ?? "",
  );
  if (
    match === null ||
    closing?.review !== "accepted" ||
    closing.githubIssueClosedAt !== null
  ) {
    return;
  }
  const [, owner, repo, number] = match;
  try {
    const client = await getGithubOrgClient();
    if (client === null) {
      throw new Error("GitHub is not configured");
    }
    await client.octokit.rest.issues.update({
      owner,
      repo,
      issue_number: Number(number),
      state: "closed",
      state_reason: "completed",
    });
    await db
      .update(projectClosing)
      .set({ githubIssueClosedAt: new Date(), githubNotice: null })
      .where(where);
  } catch (error) {
    console.warn("Failed to close the report task:", error);
    await db
      .update(projectClosing)
      .set({ githubNotice: "Nie udało się zamknąć zadania na GitHubie." })
      .where(where);
  }
}
