import { and, eq, inArray, sql } from "drizzle-orm";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { accessRule, accessTarget } from "@/db/schema/access";
import { githubLegacyTeamSlug } from "@/db/schema/github";
import { project, team } from "@/db/schema/projects";
import { roleDefinition } from "@/db/schema/roles";
import { withRollback } from "@/lib/access/operations";

function customBlock(): string[] {
  const migration = readFileSync(
    "drizzle/0027_github_team_repo_permissions.sql",
    "utf8",
  );
  const start = migration.indexOf("-- BEGIN CUSTOM SQL");
  const end = migration.indexOf("-- END CUSTOM SQL");
  return migration
    .slice(start, end)
    .split("--> statement-breakpoint")
    .map((statement) => statement.trim())
    .filter((statement) => statement !== "");
}

describe("github team slug migration", () => {
  it("converts slugs matching a live team case-insensitively and keeps the rest as proposals", async () => {
    const rules = await withRollback(async (tx) => {
      await tx.execute(sql`ALTER TABLE team ADD COLUMN github_team_slug text`);
      await tx.execute(
        sql`ALTER TABLE role_definition ADD COLUMN github_team_slug text`,
      );
      await tx.insert(accessTarget).values([
        {
          provider: "github",
          kind: "github_team",
          externalId: "7001",
          label: "Frontend",
          metadata: { slug: "frontend" },
        },
        {
          provider: "github",
          kind: "github_team",
          externalId: "7002",
          label: "Gone",
          metadata: { slug: "gone" },
          deletedAt: new Date(),
        },
      ]);
      const [projectRow] = await tx
        .insert(project)
        .values({ name: "Migracja", slug: `migracja-${Date.now()}` })
        .returning();
      const [mapped, deleted, unknown, blank] = await tx
        .insert(team)
        .values([
          { projectId: projectRow.id, name: "A" },
          { projectId: projectRow.id, name: "B" },
          { projectId: projectRow.id, name: "C" },
          { projectId: projectRow.id, name: "D" },
        ])
        .returning();
      await tx.execute(sql`
        UPDATE team SET github_team_slug = CASE id
          WHEN ${mapped.id} THEN ' Frontend '
          WHEN ${deleted.id} THEN 'gone'
          WHEN ${unknown.id} THEN ' nope '
          WHEN ${blank.id} THEN '  '
        END WHERE project_id = ${projectRow.id}`);
      const [roleRow] = await tx
        .insert(roleDefinition)
        .values({ scope: "section", name: "Rola z GitHuba" })
        .returning();
      await tx.execute(
        sql`UPDATE role_definition SET github_team_slug = 'FRONTEND' WHERE id = ${roleRow.id}`,
      );
      const [orphanRole] = await tx
        .insert(roleDefinition)
        .values({ scope: "section", name: "Rola bez zespołu" })
        .returning();
      await tx.execute(
        sql`UPDATE role_definition SET github_team_slug = 'Missing-Team' WHERE id = ${orphanRole.id}`,
      );
      for (const statement of customBlock()) {
        await tx.execute(sql.raw(statement));
      }
      // Other test files may leave legacy slugs behind in the shared
      // database, so only look at the rows this test created.
      const subjectIds = [
        mapped.id,
        roleRow.id,
        deleted.id,
        unknown.id,
        orphanRole.id,
      ];
      return {
        mapped: mapped.id,
        role: roleRow.id,
        deleted: deleted.id,
        unknown: unknown.id,
        orphanRole: orphanRole.id,
        legacy: await tx
          .select()
          .from(githubLegacyTeamSlug)
          .where(inArray(githubLegacyTeamSlug.subjectId, subjectIds)),
        rows: await tx
          .select()
          .from(accessRule)
          .where(
            and(
              eq(accessRule.targetKind, "github_team"),
              inArray(accessRule.subjectId, subjectIds),
            ),
          ),
      };
    });
    expect(
      rules.rows
        .map(({ subjectType, subjectId, targetId }) => ({
          subjectType,
          subjectId,
          targetId,
        }))
        .toSorted((a, b) => a.subjectType.localeCompare(b.subjectType)),
    ).toEqual([
      {
        subjectType: "role_definition",
        subjectId: rules.role,
        targetId: "7001",
      },
      { subjectType: "team", subjectId: rules.mapped, targetId: "7001" },
    ]);
    expect(
      rules.legacy
        .map(({ subjectType, subjectId, slug }) => ({
          subjectType,
          subjectId,
          slug,
        }))
        .toSorted((a, b) => a.slug.localeCompare(b.slug)),
    ).toEqual(
      [
        { subjectType: "team", subjectId: rules.deleted, slug: "gone" },
        { subjectType: "team", subjectId: rules.unknown, slug: "nope" },
        {
          subjectType: "role_definition",
          subjectId: rules.orphanRole,
          slug: "Missing-Team",
        },
      ].toSorted((a, b) => a.slug.localeCompare(b.slug)),
    );
  });
});
