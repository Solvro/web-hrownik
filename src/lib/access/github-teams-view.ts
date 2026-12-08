import { and, eq, inArray, sql } from "drizzle-orm";

import { db } from "@/db";
import {
  accessRule,
  accessTarget,
  externalMembership,
} from "@/db/schema/access";
import { githubTeamRepoPermission } from "@/db/schema/github";
import { project, team } from "@/db/schema/projects";

import type { ProjectTeamPlan } from "./github-conventions";
import { missingProjectTeams, planProjectTeams } from "./github-conventions";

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
}

/** Projects whose conventional GitHub teams don't all exist yet. */
export async function loadProjectTeamSetups(): Promise<ProjectTeamSetup[]> {
  const [projects, teams, targets] = await Promise.all([
    db.select().from(project),
    db.select().from(team),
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
  return projects
    .filter(({ status }) => status !== "completed")
    .flatMap((row) => {
      const missing = missingProjectTeams(
        planProjectTeams(
          row,
          teams.filter(({ projectId }) => projectId === row.id),
        ),
        existing,
      );
      return missing.length === 0
        ? []
        : [{ projectId: row.id, projectName: row.name, missing }];
    });
}

export interface TeamGithubChip {
  state: "ok" | "missing" | "deleted" | "unmapped";
  ruleId: string | null;
  targetId: string | null;
  label: string | null;
  /** The GitHub team name the naming convention gives this team. */
  conventionName: string;
}

/**
 * The GitHub team mapped to each HRownik team of a project: whether the
 * team exists, was deleted on GitHub, is unknown to the catalogue, or no
 * rule maps it.
 */
export async function loadTeamGithubChips(
  projectId: string,
): Promise<Record<string, TeamGithubChip>> {
  const [projectRow] = await db
    .select()
    .from(project)
    .where(eq(project.id, projectId));
  const teams = await db
    .select({ id: team.id, name: team.name })
    .from(team)
    .where(eq(team.projectId, projectId));
  if (projectRow === undefined || teams.length === 0) {
    return {};
  }
  const [rules, targets] = await Promise.all([
    db
      .select()
      .from(accessRule)
      .where(
        and(
          eq(accessRule.provider, "github"),
          eq(accessRule.subjectType, "team"),
          eq(accessRule.targetKind, "github_team"),
          inArray(
            accessRule.subjectId,
            teams.map(({ id }) => id),
          ),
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
  const byExternalId = new Map(targets.map((row) => [row.externalId, row]));
  const plan = planProjectTeams(projectRow, teams);
  return Object.fromEntries(
    teams.map(({ id }) => {
      const rule = rules.find(({ subjectId }) => subjectId === id);
      const conventionName =
        plan.find(({ teamId }) => teamId === id)?.name ?? "";
      if (rule === undefined) {
        return [
          id,
          {
            state: "unmapped",
            ruleId: null,
            targetId: null,
            label: null,
            conventionName,
          } satisfies TeamGithubChip,
        ];
      }
      const target = byExternalId.get(rule.targetId);
      let state: TeamGithubChip["state"] = "ok";
      if (target === undefined) {
        state = "missing";
      } else if (target.deletedAt !== null) {
        state = "deleted";
      }
      return [
        id,
        {
          state,
          ruleId: rule.id,
          targetId: rule.targetId,
          label: target?.label ?? rule.targetLabel,
          conventionName,
        } satisfies TeamGithubChip,
      ];
    }),
  );
}
