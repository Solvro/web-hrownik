import { and, eq, isNotNull, sql } from "drizzle-orm";

import { db } from "@/db";
import {
  accessRule,
  accessTarget,
  externalMembership,
} from "@/db/schema/access";
import { githubTeamRepoPermission } from "@/db/schema/github";
import { project, team } from "@/db/schema/projects";
import { roleDefinition } from "@/db/schema/roles";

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

export interface MappingProposal {
  subjectType: "team" | "role_definition";
  subjectId: string;
  subjectLabel: string;
  githubTeamId: string;
  githubTeamLabel: string;
}

/**
 * Legacy `github_team_slug` values that resolve to a team of the catalogue
 * and aren't mapped by a rule yet, offered for review.
 */
export async function loadMappingProposals(): Promise<MappingProposal[]> {
  const [targets, rules, teams, roles] = await Promise.all([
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
      .select()
      .from(accessRule)
      .where(eq(accessRule.targetKind, "github_team")),
    db
      .select({
        id: team.id,
        name: team.name,
        slug: team.githubTeamSlug,
        projectName: project.name,
      })
      .from(team)
      .innerJoin(project, eq(project.id, team.projectId))
      .where(isNotNull(team.githubTeamSlug)),
    db
      .select({
        id: roleDefinition.id,
        name: roleDefinition.name,
        slug: roleDefinition.githubTeamSlug,
      })
      .from(roleDefinition)
      .where(isNotNull(roleDefinition.githubTeamSlug)),
  ]);
  const bySlug = new Map(
    targets.flatMap((row) => {
      const slug: unknown = row.metadata.slug;
      return row.deletedAt === null && typeof slug === "string"
        ? [[slug, row] as const]
        : [];
    }),
  );
  const mappedPairs = new Set(
    rules.map(
      (rule) => `${rule.subjectType}|${rule.subjectId}|${rule.targetId}`,
    ),
  );
  const candidates = [
    ...teams.map((row) => ({
      subjectType: "team" as const,
      subjectId: row.id,
      subjectLabel: `${row.projectName}: ${row.name}`,
      slug: row.slug,
    })),
    ...roles.map((row) => ({
      subjectType: "role_definition" as const,
      subjectId: row.id,
      subjectLabel: row.name,
      slug: row.slug,
    })),
  ];
  return candidates.flatMap((candidate) => {
    const target =
      candidate.slug === null ? undefined : bySlug.get(candidate.slug);
    return target === undefined ||
      mappedPairs.has(
        `${candidate.subjectType}|${candidate.subjectId}|${target.externalId}`,
      )
      ? []
      : [
          {
            subjectType: candidate.subjectType,
            subjectId: candidate.subjectId,
            subjectLabel: candidate.subjectLabel,
            githubTeamId: target.externalId,
            githubTeamLabel: target.label,
          },
        ];
  });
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
