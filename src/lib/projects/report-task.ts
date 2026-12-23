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

/** Tells an issue of this round apart from any other. */
function marker(projectId: string, startedAt: Date): string {
  return `<!-- hrownik-project-report:${projectId}:${String(startedAt.getTime())} -->`;
}

const CLOSE_FAILED_NOTICE = "Nie udało się zamknąć zadania na GitHubie.";

function joinNotices(...notices: (string | null)[]): string | null {
  const present = notices.filter((notice) => notice !== null && notice !== "");
  return present.length === 0 ? null : present.join(" ");
}

function issueBody(path: string, hidden: string): string {
  return [
    "Projekt został zakończony. Kroki do wykonania:",
    "",
    "1. Utwórz dokument sprawozdania w katalogu projektu na Dysku Google.",
    "2. Wklej link do dokumentu w HRowniku.",
    "3. Uzupełnij sprawozdanie.",
    "4. Przekaż sprawozdanie do akceptacji zarządu.",
    "",
    `Postęp: ${env.NEXT_PUBLIC_APP_URL}/projects/${path}`,
    "",
    hidden,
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

type ReportedProject = Pick<
  typeof project.$inferSelect,
  "id" | "name" | "slug" | "visibility"
>;

async function createIssue(
  projectRow: ReportedProject,
  startedAt: Date,
): Promise<{ issue: Issue; notice: string | null }> {
  const { octokit, owner, repo } = await requireClient();
  const hidden = marker(projectRow.id, startedAt);
  // An earlier attempt may have created it without us learning about it.
  const recent = await octokit.paginate(octokit.rest.issues.listForRepo, {
    owner,
    repo,
    state: "all",
    since: startedAt.toISOString(),
    per_page: 100,
  });
  const found = recent.find((issue) => issue.body?.includes(hidden) === true);
  if (found !== undefined) {
    return { issue: found, notice: null };
  }

  // The name of a project that isn't public stays out of a public repository.
  let discreet = false;
  if (projectRow.visibility !== "public") {
    const { data } = await octokit.rest.repos.get({ owner, repo });
    discreet = !data.private;
  }
  const assignees = await leaderLogins(projectRow.id);
  const request = {
    owner,
    repo,
    title: discreet
      ? "Wypełnij sprawozdanie projektu"
      : `Wypełnij sprawozdanie projektu ${projectRow.name}`,
    body: issueBody(discreet ? projectRow.id : projectRow.slug, hidden),
  };
  const unassigned =
    "Zadanie nie ma przypisanych osób: sprawdź konta GitHub liderów projektu.";
  if (assignees.length > 0) {
    try {
      const { data } = await octokit.rest.issues.create({
        ...request,
        assignees,
      });
      // GitHub silently drops people without access to the repository.
      const assigned = new Set(
        data.assignees?.map((user) => user.login.toLowerCase()),
      );
      const dropped = assignees.filter(
        (login) => !assigned.has(login.toLowerCase()),
      );
      return {
        issue: data,
        notice:
          dropped.length === 0
            ? null
            : `GitHub nie przypisał do zadania: ${dropped.join(", ")}. Sprawdź ich dostęp do repozytorium.`,
      };
    } catch (error) {
      // 422: a stored login no longer exists. The task matters more.
      if ((error as { status?: number }).status !== 422) {
        throw error;
      }
    }
  }
  const { data } = await octokit.rest.issues.create(request);
  return { issue: data, notice: unassigned };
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

export type ReportTaskOutcome =
  | "created"
  | "failed"
  | "not_configured"
  | "exists"
  | "in_progress"
  | "accepted"
  | "not_started";

/**
 * Creates the report task unless it already exists or is being created. A
 * GitHub failure is stored for the project page instead of thrown, so it
 * never blocks what the caller was doing.
 */
export async function createReportTask(
  projectId: string,
): Promise<ReportTaskOutcome> {
  if (!isReportTaskConfigured()) {
    return "not_configured";
  }
  const byProject = eq(projectClosing.projectId, projectId);
  const claim = new Date();
  const claimed = await db
    .update(projectClosing)
    .set({ githubIssueClaimedAt: claim })
    .where(
      and(
        byProject,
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
            new Date(claim.getTime() - CLAIM_TTL_MS),
          ),
        ),
      ),
    )
    .returning({ startedAt: projectClosing.startedAt });
  const closing = claimed.at(0);
  if (closing === undefined) {
    const current = await db.query.projectClosing.findFirst({
      where: byProject,
    });
    if (current === undefined) {
      return "not_started";
    }
    if (current.githubIssueUrl !== null) {
      return "exists";
    }
    return current.review === "accepted" ? "accepted" : "in_progress";
  }
  const projectRow = await db.query.project.findFirst({
    where: eq(project.id, projectId),
    columns: { id: true, name: true, slug: true, visibility: true },
  });
  if (projectRow === undefined) {
    return "not_started";
  }

  // Nothing is stored if a new round has started in the meantime.
  const mine = and(byProject, eq(projectClosing.githubIssueClaimedAt, claim));
  try {
    const { issue, notice } = await createIssue(projectRow, closing.startedAt);
    // Stored before anything else can fail.
    await db
      .update(projectClosing)
      .set({ githubIssueUrl: issue.html_url, githubNotice: notice })
      .where(mine);
    const boardNotice = await addToBoard(issue);
    if (boardNotice !== null) {
      await db
        .update(projectClosing)
        .set({ githubNotice: joinNotices(notice, boardNotice) })
        .where(mine);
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
      .where(mine);
    return "failed";
  }
  // The board may have accepted the report while the issue was being created.
  await closeReportTask(projectId);
  return "created";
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
    const notice = closing.githubNotice
      ?.replace(CLOSE_FAILED_NOTICE, "")
      .trim();
    await db
      .update(projectClosing)
      .set({
        githubIssueClosedAt: new Date(),
        githubNotice: joinNotices(notice ?? null),
      })
      .where(where);
  } catch (error) {
    console.warn("Failed to close the report task:", error);
    await db
      .update(projectClosing)
      .set({
        githubNotice: joinNotices(
          closing.githubNotice?.replace(CLOSE_FAILED_NOTICE, "").trim() ?? null,
          CLOSE_FAILED_NOTICE,
        ),
      })
      .where(where);
  }
}
