import type { Octokit } from "@octokit/rest";
import {
  and,
  asc,
  desc,
  eq,
  gte,
  isNotNull,
  isNull,
  or,
  sql,
} from "drizzle-orm";

import type { DatabaseExecutor } from "@/db";
import { db } from "@/db";
import { externalAccount } from "@/db/schema/access";
import { githubActivityEvent, projectRepository } from "@/db/schema/github";
import { member, memberEmail } from "@/db/schema/members";
import { env } from "@/env";
import { isBotLogin } from "@/lib/github-login";

import { getGithubOctokit } from "./github";
import {
  findMemberIdByGithubLogin,
  getMemberIdsByGithubLogin,
  githubLoginEquals,
  normalizeEmail,
  normalizeGithubLogin,
  resolveCommitAuthor,
} from "./github-members";
import {
  claimLegacyRepositoryId,
  isOutsideOrg,
  updateFullName,
} from "./github-repositories";
import type { RepositoryGithubStatus } from "./github-repositories";

export { isBotLogin } from "@/lib/github-login";

/**
 * Rows written before the `title` column existed have no stored commit
 * message / PR / issue title — fall back to a generic label for those.
 */
export function fallbackActivityTitle(event: {
  type: "commit" | "pull_request" | "issue";
  externalId: string;
}): string {
  switch (event.type) {
    case "commit": {
      return `Commit ${event.externalId.slice(0, 7)}`;
    }
    case "pull_request": {
      return `Pull request #${event.externalId}`;
    }
    case "issue": {
      return `Issue #${event.externalId}`;
    }
  }
}

interface RepoRef {
  id: string;
  projectId: string;
  githubRepoFullName: string;
  githubRepoId?: string;
  githubStatus?: RepositoryGithubStatus;
}

interface NewActivityEvent {
  projectRepositoryId: string;
  projectId: string;
  memberId: string | null;
  githubLogin: string | null;
  authorName: string | null;
  authorEmail: string | null;
  type: "commit" | "pull_request" | "issue";
  externalId: string;
  occurredAt: Date;
  url: string;
  title: string;
}

async function getMemberIdByEmail(): Promise<Map<string, string>> {
  const rows = await db
    .select({ id: member.id, email: memberEmail.email })
    .from(memberEmail)
    .innerJoin(member, eq(memberEmail.memberId, member.id))
    .orderBy(asc(member.createdAt), asc(member.id));
  const map = new Map<string, string>();
  for (const row of rows) {
    const key = normalizeEmail(row.email);
    if (key !== "" && !map.has(key)) {
      map.set(key, row.id);
    }
  }
  return map;
}

/**
 * Activity events are attributed to a member at insert time only (sync /
 * webhook). If a member's GitHub username is added or changed after their
 * events were already recorded — e.g. their profile is created well after
 * the initial project backfill — those existing rows are stuck with
 * memberId = null forever unless explicitly re-attributed here.
 */
export async function reattributeActivityForMember(
  memberId: string,
  githubUsername: string,
  executor: DatabaseExecutor = db,
): Promise<number> {
  // A typed hint must never claim activity belonging to a linked account.
  if (
    (await findMemberIdByGithubLogin(githubUsername, executor)) !== memberId
  ) {
    return 0;
  }
  const updated = await executor
    .update(githubActivityEvent)
    .set({ memberId })
    .where(
      and(
        isNull(githubActivityEvent.memberId),
        githubLoginEquals(githubActivityEvent.githubLogin, githubUsername),
      ),
    )
    .returning({ id: githubActivityEvent.id });
  return updated.length;
}

async function getSinceDate(repoId: string): Promise<Date | undefined> {
  const lastEvent = await db.query.githubActivityEvent.findFirst({
    where: eq(githubActivityEvent.projectRepositoryId, repoId),
    orderBy: desc(githubActivityEvent.occurredAt),
  });
  if (lastEvent !== undefined) {
    return lastEvent.occurredAt;
  }
  return undefined;
}

function isNotFoundError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "status" in error &&
    error.status === 404
  );
}

/**
 * Makes sure the stored name/id/status of a repository match GitHub before
 * syncing: looks the repo up by its id (survives renames and transfers), or
 * by name when the id was never recorded, and repairs the row. Returns the
 * current full name to use for API calls.
 */
async function reconcileRepository(
  repo: RepoRef,
  octokit: Octokit,
): Promise<string> {
  const knownId =
    repo.githubRepoId === undefined || repo.githubRepoId === "0"
      ? null
      : repo.githubRepoId;

  let data: { id: number; full_name: string; archived: boolean };
  try {
    if (knownId === null) {
      const [owner, name] = repo.githubRepoFullName.split("/");
      const response = await octokit.rest.repos.get({ owner, repo: name });
      data = response.data;
    } else {
      const response = await octokit.request("GET /repositories/{id}", {
        id: Number(knownId),
      });
      data = response.data as typeof data;
    }
  } catch (error) {
    if (knownId !== null && isNotFoundError(error)) {
      await db
        .update(projectRepository)
        .set({ githubStatus: "deleted", githubStatusChangedAt: new Date() })
        .where(eq(projectRepository.id, repo.id));
      throw new Error(
        "Nie znaleziono repozytorium na GitHubie — mogło zostać usunięte albo aplikacja straciła do niego dostęp.",
        { cause: error },
      );
    }
    throw error;
  }

  const updates: Partial<typeof projectRepository.$inferInsert> = {};
  if (knownId === null) {
    const claimed = await claimLegacyRepositoryId(repo.id, String(data.id));
    if (claimed === null) {
      throw new Error(
        "Powiązanie repozytorium zmieniło się podczas synchronizacji. Odśwież stronę i spróbuj ponownie.",
      );
    }
  }
  const desiredStatus: RepositoryGithubStatus = data.archived
    ? "archived"
    : isOutsideOrg(data.full_name, env.GITHUB_ORG)
      ? "transferred"
      : "active";
  if (desiredStatus !== repo.githubStatus) {
    updates.githubStatus = desiredStatus;
    updates.githubStatusChangedAt = new Date();
  }
  if (Object.keys(updates).length > 0) {
    await db
      .update(projectRepository)
      .set(updates)
      .where(eq(projectRepository.id, repo.id));
  }
  if (data.full_name !== repo.githubRepoFullName) {
    await updateFullName(repo.id, data.full_name);
  }
  return data.full_name;
}

export async function syncProjectRepositoryActivity(
  repo: RepoRef,
  octokit: Octokit,
  memberIdByLogin: Map<string, string>,
  fullHistory = true,
  memberIdByEmail = new Map<string, string>(),
): Promise<number> {
  const linked = await db
    .select({
      externalId: externalAccount.externalId,
      memberId: externalAccount.memberId,
    })
    .from(externalAccount)
    .where(
      and(
        eq(externalAccount.provider, "github"),
        isNotNull(externalAccount.memberId),
      ),
    );
  const byId = new Map(
    linked.map((account) => [account.externalId, account.memberId]),
  );
  const linkedMembers = new Set(linked.map((account) => account.memberId));
  const authorMember = (id: number | undefined, login: string | null) => {
    if (id !== undefined) {
      const owner = byId.get(String(id));
      if (owner !== undefined) {
        return owner;
      }
    }
    const candidate =
      login === null
        ? undefined
        : memberIdByLogin.get(normalizeGithubLogin(login));
    return id !== undefined &&
      candidate !== undefined &&
      linkedMembers.has(candidate)
      ? undefined
      : candidate;
  };
  const [owner, repoName] = repo.githubRepoFullName.split("/");

  const since = fullHistory ? undefined : await getSinceDate(repo.id);
  const events: NewActivityEvent[] = [];

  // Without `sha`, GitHub lists commits from the default branch only, matching the webhook push filter (isDefaultBranchPush).
  const commits = await octokit.paginate(octokit.rest.repos.listCommits, {
    owner,
    repo: repoName,
    per_page: 100,
    ...(since === undefined ? {} : { since: since.toISOString() }),
  });
  for (const commit of commits) {
    const author = resolveCommitAuthor({
      username: commit.author?.login,
      name: commit.commit.author?.name,
      email: commit.commit.author?.email,
    });
    if (isBotLogin(author.githubLogin ?? author.authorName ?? "")) {
      continue;
    }
    const occurredAt =
      commit.commit.author?.date ?? commit.commit.committer?.date;
    events.push({
      projectRepositoryId: repo.id,
      projectId: repo.projectId,
      memberId:
        authorMember(commit.author?.id, author.githubLogin) ??
        (author.emailKey === null
          ? undefined
          : memberIdByEmail.get(author.emailKey)) ??
        null,
      githubLogin: author.githubLogin,
      authorName: author.authorName,
      authorEmail: author.authorEmail,
      type: "commit",
      externalId: commit.sha,
      occurredAt: occurredAt === undefined ? new Date() : new Date(occurredAt),
      url: commit.html_url,
      title: commit.commit.message.split("\n")[0] ?? commit.commit.message,
    });
  }

  // issues.listForRepo returns both issues and PRs — items with a
  // `pull_request` key are PRs, so one call covers both event types.
  const issuesAndPrs = await octokit.paginate(octokit.rest.issues.listForRepo, {
    owner,
    repo: repoName,
    state: "all",
    per_page: 100,
    ...(since === undefined ? {} : { since: since.toISOString() }),
  });
  for (const item of issuesAndPrs) {
    const login = item.user?.login ?? null;
    if (login === null || isBotLogin(login)) {
      continue;
    }
    events.push({
      projectRepositoryId: repo.id,
      projectId: repo.projectId,
      memberId: authorMember(item.user?.id, login) ?? null,
      githubLogin: login,
      authorName: null,
      authorEmail: null,
      type: item.pull_request === undefined ? "issue" : "pull_request",
      externalId: String(item.number),
      occurredAt: new Date(item.created_at),
      url: item.html_url,
      title: item.title,
    });
  }

  return upsertActivityEvents(events);
}

/**
 * Inserts events, repairing the author identity of rows that already exist
 * (e.g. legacy rows that stored an author name as the login). Returns the
 * number of newly inserted rows.
 */
export async function upsertActivityEvents(
  events: NewActivityEvent[],
): Promise<number> {
  // ON CONFLICT DO UPDATE can't touch the same row twice in one statement.
  const unique = new Map<string, NewActivityEvent>();
  for (const event of events) {
    const key = `${event.projectRepositoryId}:${event.type}:${event.externalId}`;
    if (!unique.has(key)) {
      unique.set(key, event);
    }
  }
  if (unique.size === 0) {
    return 0;
  }
  const rows = await db
    .insert(githubActivityEvent)
    .values([...unique.values()])
    .onConflictDoUpdate({
      target: [
        githubActivityEvent.projectRepositoryId,
        githubActivityEvent.type,
        githubActivityEvent.externalId,
      ],
      set: {
        githubLogin: sql`excluded.github_login`,
        authorName: sql`excluded.author_name`,
        authorEmail: sql`excluded.author_email`,
        memberId: sql`coalesce(${githubActivityEvent.memberId}, excluded.member_id)`,
      },
    })
    .returning({ inserted: sql<boolean>`(xmax = 0)` });
  return rows.filter((row) => row.inserted).length;
}

export interface SyncResult {
  repo: string;
  eventsFetched?: number;
  error?: string;
}

function formatGithubSyncError(error: unknown): string {
  if (typeof error === "object" && error !== null && "status" in error) {
    const status = Number(error.status);
    const message =
      "message" in error && typeof error.message === "string"
        ? error.message
        : "";

    if (status === 401) {
      return "GitHub odrzucił uwierzytelnienie aplikacji. Sprawdź konfigurację GitHub App.";
    }
    if (status === 403) {
      if (message.toLowerCase().includes("rate limit")) {
        return "Przekroczono limit zapytań GitHub API. Spróbuj ponownie później.";
      }
      if (message.toLowerCase().includes("resource not accessible")) {
        return "Aplikacja GitHub nie ma wymaganych uprawnień do tego repozytorium. Sprawdź uprawnienia instalacji, szczególnie odczyt Contents, Issues i Pull requests.";
      }
      return `GitHub API odmówiło dostępu (${status}). ${message}`.trim();
    }
    if (status === 404) {
      return "Repozytorium nie jest dostępne dla instalacji GitHub App albo nie istnieje. Sprawdź, czy aplikacja jest zainstalowana dla tego repozytorium.";
    }
    if (status >= 500) {
      return `GitHub API chwilowo nie odpowiada (${status}). Spróbuj ponownie później.`;
    }
    if (message !== "") {
      return `GitHub API zwróciło błąd (${status}): ${message}`;
    }
  }

  return error instanceof Error ? error.message : String(error);
}

/**
 * On-demand REST backfill for a known set of repos — used right after a
 * repo is linked to a project (so its history isn't empty until the next
 * webhook event) and from the manual "Synchronizuj aktywność" button.
 * Ongoing activity otherwise arrives via /api/webhooks/github.
 */
export async function syncRepositories(
  repos: RepoRef[],
  options: { fullHistory?: boolean } = {},
): Promise<SyncResult[]> {
  if (repos.length === 0) {
    return [];
  }

  let octokit;
  try {
    octokit = await getGithubOctokit();
  } catch (error) {
    console.warn("Failed to resolve GitHub App installation:", error);
    const message = formatGithubSyncError(error);
    return repos.map((repo) => ({
      repo: repo.githubRepoFullName,
      error: message,
    }));
  }
  if (octokit === null) {
    return repos.map((repo) => ({
      repo: repo.githubRepoFullName,
      error: "Integracja z GitHub nie jest skonfigurowana.",
    }));
  }

  const memberIdByLogin = await getMemberIdsByGithubLogin();
  const memberIdByEmail = await getMemberIdByEmail();
  const fullHistory = options.fullHistory ?? true;

  const results: SyncResult[] = [];
  for (const repo of repos) {
    let reportedName = repo.githubRepoFullName;
    try {
      reportedName = await reconcileRepository(repo, octokit);
      const eventsFetched = await syncProjectRepositoryActivity(
        { ...repo, githubRepoFullName: reportedName },
        octokit,
        memberIdByLogin,
        fullHistory,
        memberIdByEmail,
      );
      results.push({ repo: reportedName, eventsFetched });
    } catch (error) {
      console.warn(`Failed to sync activity for ${reportedName}:`, error);
      results.push({
        repo: reportedName,
        error: formatGithubSyncError(error),
      });
    }
  }
  return results;
}

export interface DailyActivityCount {
  date: string;
  count: number;
}

export async function getProjectDailyActivity(
  projectId: string,
  since?: Date,
): Promise<DailyActivityCount[]> {
  return db
    .select({
      date: sql<string>`to_char(${githubActivityEvent.occurredAt}, 'YYYY-MM-DD')`,
      count: sql<number>`count(*)::int`,
    })
    .from(githubActivityEvent)
    .where(
      since === undefined
        ? eq(githubActivityEvent.projectId, projectId)
        : and(
            eq(githubActivityEvent.projectId, projectId),
            gte(githubActivityEvent.occurredAt, since),
          ),
    )
    .groupBy(sql`to_char(${githubActivityEvent.occurredAt}, 'YYYY-MM-DD')`);
}

export async function getMemberDailyActivity(
  memberId: string,
  since?: Date,
): Promise<DailyActivityCount[]> {
  return db
    .select({
      date: sql<string>`to_char(${githubActivityEvent.occurredAt}, 'YYYY-MM-DD')`,
      count: sql<number>`count(*)::int`,
    })
    .from(githubActivityEvent)
    .where(
      since === undefined
        ? eq(githubActivityEvent.memberId, memberId)
        : and(
            eq(githubActivityEvent.memberId, memberId),
            gte(githubActivityEvent.occurredAt, since),
          ),
    )
    .groupBy(sql`to_char(${githubActivityEvent.occurredAt}, 'YYYY-MM-DD')`);
}

export interface ContributorRankingEntry {
  memberId: string | null;
  fullName: string | null;
  githubLogin: string | null;
  authorName: string | null;
  eventCount: number;
}

export async function getContributorRanking(
  projectId: string,
  since?: Date,
  limit = 5,
  options?: { includeExternal?: boolean; includeBots?: boolean },
): Promise<ContributorRankingEntry[]> {
  const includeExternal = options?.includeExternal ?? true;
  const includeBots = options?.includeBots ?? false;
  return (
    db
      .select({
        memberId: githubActivityEvent.memberId,
        githubLogin: sql<
          string | null
        >`max(${githubActivityEvent.githubLogin})`,
        authorName: sql<string | null>`max(${githubActivityEvent.authorName})`,
        fullName: member.fullName,
        eventCount: sql<number>`count(*)::int`,
      })
      .from(githubActivityEvent)
      .leftJoin(member, eq(githubActivityEvent.memberId, member.id))
      .where(
        and(
          eq(githubActivityEvent.projectId, projectId),
          // Login-less commits only count when attributed to a member.
          or(
            isNotNull(githubActivityEvent.githubLogin),
            isNotNull(githubActivityEvent.memberId),
          ),
          since === undefined
            ? undefined
            : gte(githubActivityEvent.occurredAt, since),
          // Applied before LIMIT so excluded rows don't eat the limit.
          includeExternal ? undefined : isNotNull(githubActivityEvent.memberId),
          includeBots
            ? undefined
            : or(
                isNull(githubActivityEvent.githubLogin),
                sql`lower(${githubActivityEvent.githubLogin}) not like '%[bot]'`,
              ),
        ),
      )
      // One row per member (all their logins/emails merged), one per login
      // for unattributed contributors.
      .groupBy(
        githubActivityEvent.memberId,
        sql`coalesce(${githubActivityEvent.memberId}, ${githubActivityEvent.githubLogin})`,
        member.fullName,
      )
      .orderBy(desc(sql`count(*)`))
      .limit(limit)
  );
}
