import { eq } from "drizzle-orm";

import { db } from "@/db";
import { accessTarget } from "@/db/schema/access";
import { githubTeamRepoPermission } from "@/db/schema/github";

import { accountName } from "./describe";
import { getDiscrepancies } from "./discrepancies";
import {
  effectivePermission,
  loadExpectedRepoPermissions,
} from "./providers/github-repos";

export interface RepoTeamAccess {
  teamId: string;
  label: string;
  /** null = HRownik expects the team to have no access. */
  expected: string | null;
  /** What GitHub says, including access inherited from a parent team. */
  actual: string | null;
  inherited: boolean;
  mismatch: boolean;
}

export interface RepoAccess {
  teams: RepoTeamAccess[];
  /** People with access outside teams, without an exception. */
  direct: { name: string; level: string | null }[];
}

export interface RepoAccessOverview {
  /** False until a scan could read repository permissions. */
  known: boolean;
  /** By numeric repository id. */
  repos: Record<string, RepoAccess>;
}

/**
 * Expected and actual team permissions per repository, with the repository
 * discrepancies marked. Unfiltered by permissions: callers require
 * `integrations:read`.
 */
export async function loadRepoAccess(): Promise<RepoAccessOverview> {
  const [expected, snapshot, targets, discrepancies] = await Promise.all([
    loadExpectedRepoPermissions(),
    db.select().from(githubTeamRepoPermission),
    db.query.accessTarget.findMany({
      where: eq(accessTarget.provider, "github"),
    }),
    getDiscrepancies({ provider: "github" }),
  ]);
  const teams = new Map(
    targets
      .filter((row) => row.kind === "github_team")
      .map((row) => [row.externalId, row]),
  );
  const known = targets.some(
    (row) => row.kind === "github_org" && row.metadata.repoPermissions === true,
  );
  const parents = new Map(
    [...teams].map(([id, row]) => [id, row.parentExternalId]),
  );
  const own = new Map(
    snapshot.map((row) => [`${row.teamId}|${row.repoId}`, row.permission]),
  );

  const repos: Record<string, RepoAccess> = {};
  const repoEntry = (repoId: string) =>
    (repos[repoId] ??= { teams: [], direct: [] });
  const addTeam = (
    repoId: string,
    teamId: string,
    wanted: string | null,
    mismatch: boolean,
  ) => {
    const list = repoEntry(repoId).teams;
    if (list.some((entry) => entry.teamId === teamId)) {
      return;
    }
    const assigned = own.get(`${teamId}|${repoId}`) ?? null;
    const actual =
      assigned ?? effectivePermission(teamId, repoId, parents, own);
    list.push({
      teamId,
      label: teams.get(teamId)?.label ?? teamId,
      expected: wanted,
      actual,
      inherited: assigned === null && actual !== null,
      mismatch,
    });
  };

  for (const discrepancy of discrepancies) {
    if (discrepancy.target?.kind !== "github_repo") {
      continue;
    }
    const repoId = discrepancy.target.id;
    if (discrepancy.kind === "repo_permission_mismatch") {
      const teamId = discrepancy.details?.teamId;
      if (typeof teamId === "string") {
        addTeam(repoId, teamId, discrepancy.expected?.level ?? null, true);
      }
    } else if (discrepancy.kind === "direct_repo_access") {
      repoEntry(repoId).direct.push({
        name: accountName(discrepancy.account),
        level: discrepancy.actual?.level ?? null,
      });
    }
  }
  for (const row of expected) {
    if (teams.get(row.teamId)?.deletedAt === null) {
      addTeam(row.repoId, row.teamId, row.permission, false);
    }
  }
  for (const repo of Object.values(repos)) {
    repo.teams.sort((a, b) => a.label.localeCompare(b.label, "pl"));
  }
  return { known, repos };
}
