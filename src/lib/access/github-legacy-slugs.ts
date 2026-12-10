import { and, eq, isNull } from "drizzle-orm";

import { db } from "@/db";
import { accessTarget } from "@/db/schema/access";
import { githubLegacyTeamSlug } from "@/db/schema/github";
import { project, team } from "@/db/schema/projects";
import { roleDefinition } from "@/db/schema/roles";

export interface LegacyTeamSlug {
  id: string;
  subjectType: "team" | "role_definition";
  subjectId: string;
  subjectName: string;
  slug: string;
  /** The live GitHub team the slug names, or null when the scan has none. */
  target: { externalId: string; label: string } | null;
}

async function liveTeamsBySlug() {
  const targets = await db
    .select()
    .from(accessTarget)
    .where(
      and(
        eq(accessTarget.provider, "github"),
        eq(accessTarget.kind, "github_team"),
        isNull(accessTarget.deletedAt),
      ),
    );
  const bySlug = new Map<string, { externalId: string; label: string }>();
  for (const row of targets) {
    const slug: unknown = row.metadata.slug;
    if (typeof slug === "string") {
      bySlug.set(slug.toLowerCase(), {
        externalId: row.externalId,
        label: row.label,
      });
    }
  }
  return bySlug;
}

/**
 * Legacy `github_team_slug` values still waiting for a decision, resolved
 * against the scanned team catalogue (case-insensitively). Slugs whose
 * HRownik team or role no longer exists are left out.
 */
export async function loadLegacyTeamSlugs(): Promise<LegacyTeamSlug[]> {
  const [rows, teams, roles, bySlug] = await Promise.all([
    db.select().from(githubLegacyTeamSlug),
    db
      .select({ id: team.id, name: team.name, projectName: project.name })
      .from(team)
      .innerJoin(project, eq(project.id, team.projectId)),
    db
      .select({ id: roleDefinition.id, name: roleDefinition.name })
      .from(roleDefinition),
    liveTeamsBySlug(),
  ]);
  const teamNames = new Map(
    teams.map((row) => [row.id, `${row.projectName}: ${row.name}`]),
  );
  const roleNames = new Map(roles.map((row) => [row.id, row.name]));
  return rows
    .toSorted((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
    .flatMap((row) => {
      const subjectName = (
        row.subjectType === "team" ? teamNames : roleNames
      ).get(row.subjectId);
      if (
        subjectName === undefined ||
        (row.subjectType !== "team" && row.subjectType !== "role_definition")
      ) {
        return [];
      }
      return [
        {
          id: row.id,
          subjectType: row.subjectType,
          subjectId: row.subjectId,
          subjectName,
          slug: row.slug,
          target: bySlug.get(row.slug.toLowerCase()) ?? null,
        },
      ];
    });
}
