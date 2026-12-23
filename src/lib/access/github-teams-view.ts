import { and, eq, sql } from "drizzle-orm";

import { db } from "@/db";
import {
  accessRule,
  accessTarget,
  externalMembership,
} from "@/db/schema/access";
import { githubTeamRepoPermission } from "@/db/schema/github";
import { project, team } from "@/db/schema/projects";

import type { ProjectTeamPlan } from "./github-conventions";
import {
  isReservedTeamName,
  missingProjectTeams,
  planProjectTeams,
} from "./github-conventions";
import type { TeamTargetChip } from "./team-chips";
import { loadTeamTargetChips } from "./team-chips";

export interface GithubTeamNode {
  id: string;
  slug: string | null;
  name: string;
  parentId: string | null;
  memberCount: number;
  repoCount: number;
  deleted: boolean;
  mapped: boolean;
  children: GithubTeamNode[];
}

/** The organization's teams as a tree, with member/repository counts and markers. */
export async function loadGithubTeamTree(): Promise<GithubTeamNode[]> {
  const [targets, members, repos, rules] = await Promise.all([
    db
      .select()
      .from(accessTarget)
      .where(
        and(
          eq(accessTarget.provider, "github"),
          eq(accessTarget.kind, "github_team"),
        ),
      ),
    db
      .select({
        teamId: externalMembership.targetId,
        count: sql<number>`count(*)::int`,
      })
      .from(externalMembership)
      .where(eq(externalMembership.targetKind, "github_team"))
      .groupBy(externalMembership.targetId),
    db
      .select({
        teamId: githubTeamRepoPermission.teamId,
        count: sql<number>`count(*)::int`,
      })
      .from(githubTeamRepoPermission)
      .groupBy(githubTeamRepoPermission.teamId),
    db
      .select({ targetId: accessRule.targetId })
      .from(accessRule)
      .where(eq(accessRule.targetKind, "github_team")),
  ]);
  const memberCounts = new Map(members.map((row) => [row.teamId, row.count]));
  const repoCounts = new Map(repos.map((row) => [row.teamId, row.count]));
  const mapped = new Set(rules.map(({ targetId }) => targetId));
  const nodes = new Map<string, GithubTeamNode>(
    targets.map((row) => {
      const slug: unknown = row.metadata.slug;
      return [
        row.externalId,
        {
          id: row.externalId,
          slug: typeof slug === "string" ? slug : null,
          name: row.label,
          parentId: row.parentExternalId,
          memberCount: memberCounts.get(row.externalId) ?? 0,
          repoCount: repoCounts.get(row.externalId) ?? 0,
          deleted: row.deletedAt !== null,
          mapped: mapped.has(row.externalId),
          children: [],
        },
      ];
    }),
  );
  const roots: GithubTeamNode[] = [];
  for (const node of nodes.values()) {
    const parent =
      node.parentId === null ? undefined : nodes.get(node.parentId);
    (parent?.children ?? roots).push(node);
  }
  const sortNodes = (list: GithubTeamNode[]) => {
    list.sort((a, b) => a.name.localeCompare(b.name));
    for (const node of list) {
      sortNodes(node.children);
    }
  };
  sortNodes(roots);
  return roots;
}

export interface ProjectTeamSetup {
  projectId: string;
  projectName: string;
  missing: ProjectTeamPlan[];
  /** No rule maps the project's leaders to a GitHub team yet. */
  unmappedLeads: boolean;
  /** Teams whose conventional GitHub team exists but no rule maps them. */
  unmappedTeams: { teamId: string; name: string }[];
  /** A team's name clashes with the leaders' team, so it gets none. */
  reservedName: boolean;
}

/** Projects whose conventional GitHub teams or leaders mapping are missing. */
export async function loadProjectTeamSetups(): Promise<ProjectTeamSetup[]> {
  const [projects, teams, leadRules, teamRules, targets] = await Promise.all([
    db.select().from(project),
    db.select().from(team),
    db
      .select({ projectId: accessRule.subjectId })
      .from(accessRule)
      .where(
        and(
          eq(accessRule.provider, "github"),
          eq(accessRule.subjectType, "project_leads"),
          eq(accessRule.targetKind, "github_team"),
        ),
      ),
    db
      .select({ teamId: accessRule.subjectId })
      .from(accessRule)
      .where(
        and(
          eq(accessRule.provider, "github"),
          eq(accessRule.subjectType, "team"),
          eq(accessRule.targetKind, "github_team"),
        ),
      ),
    db
      .select()
      .from(accessTarget)
      .where(
        and(
          eq(accessTarget.provider, "github"),
          eq(accessTarget.kind, "github_team"),
        ),
      ),
  ]);
  const existing = targets.flatMap((row) => {
    const slug: unknown = row.metadata.slug;
    return row.deletedAt === null && typeof slug === "string" ? [slug] : [];
  });
  const mappedLeads = new Set(leadRules.map(({ projectId }) => projectId));
  const mappedTeams = new Set(teamRules.map(({ teamId }) => teamId));
  return projects
    .filter(({ status }) => status !== "completed")
    .flatMap((row) => {
      const own = teams.filter(({ projectId }) => projectId === row.id);
      const plan = planProjectTeams(row, own);
      const missing = missingProjectTeams(plan, existing);
      const unmappedLeads = !mappedLeads.has(row.id);
      const unmappedTeams = plan.flatMap(({ teamId, name }) =>
        teamId === null || mappedTeams.has(teamId) || !existing.includes(name)
          ? []
          : [{ teamId, name }],
      );
      return missing.length === 0 &&
        !unmappedLeads &&
        unmappedTeams.length === 0
        ? []
        : [
            {
              projectId: row.id,
              projectName: row.name,
              missing,
              unmappedLeads,
              unmappedTeams,
              reservedName: own.some(({ name }) => isReservedTeamName(name)),
            },
          ];
    });
}

export interface TeamGithubChip extends TeamTargetChip {
  /** The GitHub team name the naming convention gives this team. */
  conventionName: string;
}

/** The GitHub team mapped to each HRownik team of a project, see {@link loadTeamTargetChips}. */
export async function loadTeamGithubChips(
  projectId: string,
): Promise<Record<string, TeamGithubChip>> {
  const projectRow = await db.query.project.findFirst({
    where: eq(project.id, projectId),
  });
  const teams = await db
    .select({ id: team.id, name: team.name })
    .from(team)
    .where(eq(team.projectId, projectId));
  if (projectRow === undefined || teams.length === 0) {
    return {};
  }
  const chips = await loadTeamTargetChips(projectId, "github", "github_team");
  const plan = planProjectTeams(projectRow, teams);
  return Object.fromEntries(
    teams.map(({ id }): [string, TeamGithubChip] => [
      id,
      {
        ...chips[id],
        conventionName: plan.find(({ teamId }) => teamId === id)?.name ?? "",
      },
    ]),
  );
}
