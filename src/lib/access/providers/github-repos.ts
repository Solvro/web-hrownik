import { RequestError } from "@octokit/request-error";
import { and, eq, gt, inArray, isNotNull, isNull, lt, or } from "drizzle-orm";

import type { DatabaseExecutor, Transaction } from "@/db";
import { db } from "@/db";
import {
  accessException,
  accessRule,
  accessTarget,
  externalMembership,
} from "@/db/schema/access";
import {
  githubTeamRepoPermission,
  projectRepository,
  teamRepository,
} from "@/db/schema/github";
import { project, team } from "@/db/schema/projects";
import {
  getRepoById,
  listRepoDirectCollaborators,
  listTeamRepos,
} from "@/lib/integrations/github-org";
import type { RepoPermission } from "@/lib/integrations/github-org";

import { ACCESS_LEVELS, targetKey } from "../catalog";
import type {
  Discrepancy,
  PlannedOperation,
  TargetRef,
  TargetState,
} from "../types";
import { userAccount } from "./github-scan";
import type {
  ProviderDiscrepancyContext,
  ScannedAccount,
  ScannedMembership,
  ScannedTarget,
} from "./types";

const LEVELS = ACCESS_LEVELS.github_repo ?? [];
const LOOKUP_CONCURRENCY = 5;

export interface TeamRepoRow {
  teamId: string;
  repoId: string;
  permission: RepoPermission;
}

export interface RepoSnapshot {
  teamRepos: TeamRepoRow[];
  targets: ScannedTarget[];
  accounts: ScannedAccount[];
  memberships: ScannedMembership[];
}

function isDenied(error: unknown): boolean {
  return (
    error instanceof RequestError &&
    (error.status === 403 || error.status === 404)
  );
}

async function inBatches<T, R>(
  items: readonly T[],
  run: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = [];
  for (let offset = 0; offset < items.length; offset += LOOKUP_CONCURRENCY) {
    results.push(
      ...(await Promise.all(
        items
          .slice(offset, offset + LOOKUP_CONCURRENCY)
          .map(async (item) => run(item)),
      )),
    );
  }
  return results;
}

/**
 * The repository side of a full scan: what managed teams may do on
 * repositories, and who has direct access to the project repositories.
 * `null` when the app may not read it (missing Administration permission),
 * which keeps the previous repository snapshot.
 */
export async function collectRepoSnapshot(
  managedTeams: readonly { id: string; slug: string }[],
): Promise<RepoSnapshot | null> {
  const projectRepos = await db
    .select({
      id: projectRepository.githubRepoId,
      fullName: projectRepository.githubRepoFullName,
    })
    .from(projectRepository);
  try {
    const perTeam = await inBatches(managedTeams, async (managed) => ({
      managed,
      repos: await listTeamRepos(managed.slug),
    }));
    const collaborators = await inBatches(projectRepos, async (repo) => {
      try {
        const live = /^[1-9]\d*$/.test(repo.id)
          ? await getRepoById(Number(repo.id))
          : null;
        if (live === null || String(live.id) !== repo.id) {
          return { repo, users: null };
        }
        const [owner, name] = live.fullName.split("/");
        return {
          repo: { ...repo, fullName: live.fullName },
          users: await listRepoDirectCollaborators(owner, name),
        };
      } catch (error) {
        // A repository we can't see is simply not part of the snapshot.
        if (isDenied(error)) {
          return { repo, users: null };
        }
        throw error;
      }
    });

    const accounts: ScannedAccount[] = [];
    const memberships: ScannedMembership[] = [];
    const targets: ScannedTarget[] = [];
    for (const { repo, users } of collaborators) {
      if (users === null) {
        continue;
      }
      targets.push({
        kind: "github_repo",
        externalId: repo.id,
        label: repo.fullName,
        parentExternalId: null,
        metadata: { fullName: repo.fullName },
        manageable: true,
      });
      for (const user of users) {
        accounts.push(
          userAccount(
            { id: user.id, login: user.login, avatarUrl: "" },
            {
              avatarUrl: null,
            },
          ),
        );
        memberships.push({
          accountExternalId: String(user.id),
          targetKind: "github_repo",
          targetId: repo.id,
          state: "collaborator",
          level: user.permission,
          externalRef: null,
          expiresAt: null,
          detail: null,
        });
      }
    }
    return {
      teamRepos: perTeam.flatMap(({ managed, repos }) =>
        repos.map((repo) => ({
          teamId: managed.id,
          repoId: String(repo.id),
          permission: repo.permission,
        })),
      ),
      targets,
      accounts,
      memberships,
    };
  } catch (error) {
    if (isDenied(error)) {
      console.warn("[access] repository permissions not readable:", error);
      return null;
    }
    throw error;
  }
}

/**
 * Replaces the team → repository snapshot inside the scan's transaction,
 * keeping rows a webhook wrote after the scan started reading. As with
 * memberships, a webhook removal during the scan can be undone until the next.
 */
export async function persistTeamRepos(
  tx: Transaction,
  rows: readonly TeamRepoRow[],
  scanStartedAt: Date,
): Promise<void> {
  await tx
    .delete(githubTeamRepoPermission)
    .where(lt(githubTeamRepoPermission.seenAt, scanStartedAt));
  if (rows.length > 0) {
    // Set here, not by the column default, to compare with the same clock.
    const seenAt = new Date();
    await tx
      .insert(githubTeamRepoPermission)
      .values(rows.map((row) => ({ ...row, seenAt })))
      .onConflictDoNothing();
  }
}

function rank(permission: string | null): number {
  return permission === null ? -1 : LEVELS.indexOf(permission);
}

/** Highest permission along the team's parent chain (children inherit their parents'). */
export function effectivePermission(
  teamId: string,
  repoId: string,
  parents: ReadonlyMap<string, string | null>,
  actual: ReadonlyMap<string, string>,
): string | null {
  let best: string | null = null;
  const seen = new Set<string>();
  for (
    let current: string | null | undefined = teamId;
    current !== null && current !== undefined && !seen.has(current);
    current = parents.get(current)
  ) {
    seen.add(current);
    const permission = actual.get(`${current}|${repoId}`) ?? null;
    if (rank(permission) > rank(best)) {
      best = permission;
    }
  }
  return best;
}

export interface ExpectedRepoPermission {
  teamId: string;
  repoId: string;
  repoName: string;
  permission: string;
  /** `permission` is only the most the team may hold (completed project). */
  ceiling?: boolean;
  /** The team of the project's leaders. */
  leads?: boolean;
}

export interface RepoMismatch extends Omit<
  ExpectedRepoPermission,
  "permission"
> {
  /** null = the team should no longer have the repository. */
  permission: string | null;
  actual: string | null;
  /** What the team's own assignment says (differs from `actual` when inherited). */
  own: string | null;
}

/**
 * Teams missing a permission HRownik expects, or holding a different one.
 * Inheriting at least the expected level from a parent counts as correct,
 * but an explicit assignment that differs (e.g. `admin`) is a mismatch.
 */
export function findRepoMismatches(input: {
  expected: readonly ExpectedRepoPermission[];
  actual: readonly TeamRepoRow[];
  parents: ReadonlyMap<string, string | null>;
}): RepoMismatch[] {
  const actual = new Map(
    input.actual.map((row) => [`${row.teamId}|${row.repoId}`, row.permission]),
  );
  return input.expected.flatMap((expected) => {
    const own = actual.get(`${expected.teamId}|${expected.repoId}`) ?? null;
    if (
      own === expected.permission ||
      (expected.ceiling === true && rank(own) <= rank(expected.permission))
    ) {
      return [];
    }
    const effective = effectivePermission(
      expected.teamId,
      expected.repoId,
      input.parents,
      actual,
    );
    if (own === null && rank(effective) >= rank(expected.permission)) {
      return [];
    }
    return [{ ...expected, actual: effective, own }];
  });
}

/**
 * Explicit assignments of mapped teams on project repositories that HRownik
 * no longer expects. Inheritance needs no handling: only a team's own rows
 * are in the snapshot. Exceptions are account-scoped, so none apply here.
 */
export function findStaleAssignments(input: {
  expected: readonly ExpectedRepoPermission[];
  actual: readonly TeamRepoRow[];
  mappedTeams: ReadonlySet<string>;
  repoNames: ReadonlyMap<string, string>;
}): RepoMismatch[] {
  const wanted = new Set(
    input.expected.map(({ teamId, repoId }) => `${teamId}|${repoId}`),
  );
  return input.actual.flatMap((row) => {
    const repoName = input.repoNames.get(row.repoId);
    return repoName === undefined ||
      !input.mappedTeams.has(row.teamId) ||
      wanted.has(`${row.teamId}|${row.repoId}`)
      ? []
      : [
          {
            teamId: row.teamId,
            repoId: row.repoId,
            repoName,
            permission: null,
            actual: row.permission,
            own: row.permission,
          },
        ];
  });
}

/**
 * Expected permissions: every HRownik team assigned a repository, through
 * the GitHub teams its `team` rules map to, and `maintain` on all of a
 * project's repositories for the teams its `project_leads` rules map to.
 * A completed project expects nothing above `pull` (suspended ones keep
 * their permissions). Repositories match by numeric id.
 */
export async function loadExpectedRepoPermissions(
  executor: DatabaseExecutor = db,
): Promise<ExpectedRepoPermission[]> {
  const columns = {
    teamId: accessRule.targetId,
    repoId: projectRepository.githubRepoId,
    repoName: projectRepository.githubRepoFullName,
    status: project.status,
  };
  const [assigned, led] = await Promise.all([
    executor
      .select({ ...columns, permission: teamRepository.permission })
      .from(teamRepository)
      .innerJoin(team, eq(team.id, teamRepository.teamId))
      .innerJoin(
        projectRepository,
        eq(projectRepository.id, teamRepository.projectRepositoryId),
      )
      .innerJoin(project, eq(project.id, projectRepository.projectId))
      .innerJoin(
        accessRule,
        and(
          eq(accessRule.subjectType, "team"),
          eq(accessRule.subjectId, team.id),
          eq(accessRule.targetKind, "github_team"),
        ),
      ),
    executor
      .select(columns)
      .from(accessRule)
      .innerJoin(project, eq(project.id, accessRule.subjectId))
      .innerJoin(projectRepository, eq(projectRepository.projectId, project.id))
      .where(
        and(
          eq(accessRule.subjectType, "project_leads"),
          eq(accessRule.targetKind, "github_team"),
        ),
      ),
  ]);
  const rows = [
    ...assigned.map((row) => ({ ...row, leads: false })),
    ...led.map((row) => ({ ...row, permission: "maintain", leads: true })),
  ];
  // Several rules can point at one GitHub team: it needs the highest level.
  const best = new Map<string, ExpectedRepoPermission>();
  for (const { status, leads, ...row } of rows) {
    const completed = status === "completed";
    const permission = completed ? "pull" : row.permission;
    const key = `${row.teamId}|${row.repoId}`;
    const known = best.get(key);
    if (known === undefined || rank(permission) > rank(known.permission)) {
      best.set(key, { ...row, permission, ceiling: completed, leads });
    }
  }
  return [...best.values()];
}

/** What the board saw when it chose to leave a permission as it is. */
interface KeptPermission {
  keptLevel: string | null;
  expectedLevel: string | null;
}

async function loadKeptRepoPermissions(
  executor: DatabaseExecutor,
): Promise<Map<string, KeptPermission>> {
  const rows = await executor
    .select()
    .from(accessException)
    .where(
      and(
        eq(accessException.kind, "keep"),
        eq(accessException.targetKind, "github_repo"),
        isNotNull(accessException.granteeTargetId),
        or(
          isNull(accessException.expiresAt),
          gt(accessException.expiresAt, new Date()),
        ),
      ),
    );
  return new Map(
    rows.map((row) => [`${row.granteeTargetId ?? ""}|${row.targetId}`, row]),
  );
}

/** Kept only while both sides are still what the board saw. */
function isKept(
  kept: ReadonlyMap<string, KeptPermission>,
  teamId: string,
  repoId: string,
  actual: string | null,
  expected: string | null,
): boolean {
  const entry = kept.get(`${teamId}|${repoId}`);
  return entry?.keptLevel === actual && entry.expectedLevel === expected;
}

/** GitHub teams mapped by a team or leaders rule, with the project repositories they may be cleaned of. */
async function loadRemovalScope(executor: DatabaseExecutor) {
  const [mapped, repos] = await Promise.all([
    executor
      .selectDistinct({ teamId: accessRule.targetId })
      .from(accessRule)
      .where(
        and(
          inArray(accessRule.subjectType, ["team", "project_leads"]),
          eq(accessRule.targetKind, "github_team"),
        ),
      ),
    executor
      .select({
        id: projectRepository.githubRepoId,
        name: projectRepository.githubRepoFullName,
      })
      .from(projectRepository),
  ]);
  return {
    mappedTeams: new Set(mapped.map(({ teamId }) => teamId)),
    repoNames: new Map(repos.map(({ id, name }) => [id, name])),
  };
}

function repoTarget(repoId: string): TargetRef {
  return { provider: "github", kind: "github_repo", id: repoId };
}

function teamTarget(teamId: string): TargetRef {
  return { provider: "github", kind: "github_team", id: teamId };
}

function permissionReason(mismatch: RepoMismatch, teamLabel: string): string {
  const { repoName } = mismatch;
  if (mismatch.permission === null) {
    return `Zespół ${teamLabel} nie ma już przypisanego repozytorium ${repoName}.`;
  }
  if (mismatch.ceiling === true) {
    return `Projekt jest zakończony, więc zespół ${teamLabel} powinien mieć w ${repoName} najwyżej odczyt.`;
  }
  return mismatch.leads === true
    ? `Zespół liderów ${teamLabel} powinien mieć uprawnienie „maintain” w ${repoName}.`
    : `Zespół ${teamLabel} powinien mieć dostęp do ${repoName}.`;
}

function permissionOperation(
  mismatch: RepoMismatch,
  teamLabel: string,
): PlannedOperation {
  return {
    provider: "github",
    kind: "set_target_permission",
    target: repoTarget(mismatch.repoId),
    account: null,
    memberId: null,
    level: mismatch.permission,
    previousLevel: mismatch.own,
    grantee: teamTarget(mismatch.teamId),
    precondition: null,
    requires: "board",
    reasons: [permissionReason(mismatch, teamLabel)],
  };
}

/** Every difference of the stored snapshot, kept ones included. */
async function loadRepoMismatches(
  executor: DatabaseExecutor,
  targets: readonly TargetState[],
): Promise<RepoMismatch[]> {
  const [expected, snapshot, scope] = await Promise.all([
    loadExpectedRepoPermissions(executor),
    executor.select().from(githubTeamRepoPermission),
    loadRemovalScope(executor),
  ]);
  if (expected.length === 0 && snapshot.length === 0) {
    return [];
  }
  const teams = targets.filter(({ target }) => target.kind === "github_team");
  const parents = new Map(
    teams.map((state) => [state.target.id, state.parentExternalId]),
  );
  const live = new Set(
    teams
      .filter(({ deletedAt }) => deletedAt === null)
      .map(({ target }) => target.id),
  );
  // Set by the scan that could read repository permissions; without it an
  // empty snapshot would make every assigned repository look unshared.
  const snapshotKnown = targets.some(
    ({ target, metadata }) =>
      target.kind === "github_org" && metadata.repoPermissions === true,
  );
  if (!snapshotKnown) {
    return [];
  }
  const actual = snapshot.map((row) => ({
    teamId: row.teamId,
    repoId: row.repoId,
    permission: row.permission as RepoPermission,
  }));
  const liveExpected = expected.filter(({ teamId }) => live.has(teamId));
  return [
    ...findRepoMismatches({ expected: liveExpected, actual, parents }),
    ...findStaleAssignments({
      // Deleted teams count as expecting nothing: their rows are moot.
      expected,
      actual: actual.filter(({ teamId }) => live.has(teamId)),
      mappedTeams: scope.mappedTeams,
      repoNames: scope.repoNames,
    }),
  ];
}

/** Repository permission mismatches of the stored snapshot, as discrepancies. */
async function listRepoMismatchDiscrepancies(
  executor: DatabaseExecutor,
  targets: readonly TargetState[],
): Promise<Discrepancy[]> {
  const [mismatches, kept] = await Promise.all([
    loadRepoMismatches(executor, targets),
    loadKeptRepoPermissions(executor),
  ]);
  const labels = new Map(
    targets
      .filter(({ target }) => target.kind === "github_team")
      .map((state) => [state.target.id, state.label]),
  );
  const discrepancies: Discrepancy[] = [];
  for (const mismatch of mismatches) {
    const { teamId, repoId, own, permission } = mismatch;
    if (isKept(kept, teamId, repoId, own, permission)) {
      continue;
    }
    const operation = permissionOperation(
      mismatch,
      labels.get(mismatch.teamId) ?? mismatch.teamId,
    );
    discrepancies.push({
      key: `repo_permission_mismatch|github|${mismatch.teamId}|${mismatch.repoId}`,
      kind: "repo_permission_mismatch",
      provider: "github",
      memberId: null,
      account: null,
      target: repoTarget(mismatch.repoId),
      expected:
        mismatch.permission === null
          ? null
          : { level: mismatch.permission, reasons: [] },
      actual: null,
      operations: [operation],
      delegatedProjectId: null,
      candidates: [],
      details: {
        teamId: mismatch.teamId,
        teamLabel: labels.get(mismatch.teamId) ?? null,
        repoName: mismatch.repoName,
        expected: mismatch.permission,
        actual: mismatch.own,
        effective: mismatch.actual,
      },
    });
  }

  return discrepancies;
}

/**
 * Operations fixing repository permissions of the stored snapshot, for
 * previewing a mutation (computed inside its transaction).
 */
export async function listRepoMismatchOperations(
  executor: DatabaseExecutor,
  targets: readonly TargetState[],
): Promise<PlannedOperation[]> {
  const discrepancies = await listRepoMismatchDiscrepancies(executor, targets);
  return discrepancies.flatMap(({ operations }) => operations);
}

/** Provider-specific discrepancies of repositories, from the stored snapshot. */
export async function listRepoDiscrepancies(
  context: ProviderDiscrepancyContext,
): Promise<Discrepancy[]> {
  const discrepancies = await listRepoMismatchDiscrepancies(
    db,
    context.targets,
  );
  const accountsById = new Map(context.accounts.map((a) => [a.id, a]));
  for (const fact of context.memberships) {
    const account = accountsById.get(fact.accountId);
    if (
      fact.target.kind !== "github_repo" ||
      fact.state !== "collaborator" ||
      account === undefined ||
      account.isBot ||
      account.isOwner ||
      hasKeepException(context, account.id, fact.target)
    ) {
      continue;
    }
    discrepancies.push({
      key: `direct_repo_access|github|${account.id}|${fact.target.id}`,
      kind: "direct_repo_access",
      provider: "github",
      memberId: account.memberId,
      account: {
        accountId: account.id,
        externalId: account.externalId,
        handle: account.handle,
        displayName: account.displayName,
      },
      target: fact.target,
      expected: null,
      actual: {
        state: fact.state,
        level: fact.level,
        expiresAt: null,
        detail: null,
      },
      operations: [
        {
          provider: "github",
          kind: "set_target_permission",
          target: fact.target,
          account: {
            accountId: account.id,
            externalId: account.externalId,
            handle: account.handle,
            displayName: account.displayName,
          },
          memberId: account.memberId,
          level: null,
          previousLevel: fact.level,
          grantee: null,
          precondition: null,
          requires: "board",
          reasons: ["Dostęp do repozytorium poza zespołami."],
        },
      ],
      delegatedProjectId: null,
      candidates: [],
      details: null,
    });
  }
  return discrepancies;
}

function hasKeepException(
  context: ProviderDiscrepancyContext,
  accountId: string,
  target: TargetRef,
): boolean {
  return context.exceptions.some(
    (exception) =>
      exception.kind === "keep" &&
      exception.accountId === accountId &&
      (exception.target.kind === "github_org" ||
        targetKey(exception.target) === targetKey(target)) &&
      (exception.expiresAt === null || exception.expiresAt > context.now),
  );
}

/** The current difference of one team and repository, kept or not. */
export async function findRepoMismatch(
  targets: readonly TargetState[],
  teamId: string,
  repoId: string,
): Promise<RepoMismatch | undefined> {
  const mismatches = await loadRepoMismatches(db, targets);
  return mismatches.find(
    (mismatch) => mismatch.teamId === teamId && mismatch.repoId === repoId,
  );
}

/** Whether a retried repository permission change is still needed. */
export async function isRepoPermissionStillNeeded(
  operation: PlannedOperation,
): Promise<boolean> {
  if (operation.grantee === null) {
    // Removing a direct collaborator: still needed while the snapshot has them.
    const collaborators = await db
      .select({ id: externalMembership.id })
      .from(externalMembership)
      .where(
        and(
          eq(
            externalMembership.externalAccountId,
            operation.account?.accountId ?? "",
          ),
          eq(externalMembership.targetKind, "github_repo"),
          eq(externalMembership.targetId, operation.target.id),
        ),
      );
    return collaborators.length > 0;
  }
  const teamId = operation.grantee.id;
  const [kept, expected, snapshot, teams] = await Promise.all([
    loadKeptRepoPermissions(db),
    loadExpectedRepoPermissions(),
    db.select().from(githubTeamRepoPermission),
    db
      .select({
        id: accessTarget.externalId,
        parent: accessTarget.parentExternalId,
      })
      .from(accessTarget)
      .where(
        and(
          eq(accessTarget.provider, "github"),
          eq(accessTarget.kind, "github_team"),
        ),
      ),
  ]);
  const wanted = expected.find(
    (row) => row.teamId === teamId && row.repoId === operation.target.id,
  );
  const own = snapshot.find(
    (row) => row.teamId === teamId && row.repoId === operation.target.id,
  );
  if (
    isKept(
      kept,
      teamId,
      operation.target.id,
      own?.permission ?? null,
      wanted?.permission ?? null,
    )
  ) {
    return false;
  }
  if (operation.level === null) {
    // Removal: needed only while the team still holds it and isn't expected to.
    return wanted === undefined && own !== undefined;
  }
  // A queued change for a level no longer expected (e.g. the project was
  // reopened since) must not run.
  if (wanted?.permission !== operation.level) {
    return false;
  }
  return (
    findRepoMismatches({
      expected: [wanted],
      actual: snapshot.map((row) => ({
        teamId: row.teamId,
        repoId: row.repoId,
        permission: row.permission as RepoPermission,
      })),
      parents: new Map(teams.map(({ id, parent }) => [id, parent])),
    }).length > 0
  );
}
