import { eq, sql } from "drizzle-orm";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { accessRule, accessTarget } from "@/db/schema/access";
import { project, team } from "@/db/schema/projects";
import { roleDefinition } from "@/db/schema/roles";
import { withRollback } from "@/lib/access/operations";

const SNOWFLAKE = "123456789012345678";
const OTHER = "223456789012345678";

function customBlock(): string[] {
  const migration = readFileSync(
    "drizzle/0025_discord_sync_identity.sql",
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

describe("discord role id migration", () => {
  it("turns legacy role ids into access rules and ignores free text", async () => {
    const { mapped, role, rules, targets } = await withRollback(async (tx) => {
      // The migration under test dropped these; bring them back for its input.
      await tx.execute(sql`ALTER TABLE team ADD COLUMN discord_role_id text`);
      await tx.execute(
        sql`ALTER TABLE role_definition ADD COLUMN discord_role_id text`,
      );
      const [projectRow] = await tx
        .insert(project)
        .values({ name: "Migracja", slug: `migracja-${Date.now()}` })
        .returning();
      const [mappedTeam, freeText] = await tx
        .insert(team)
        .values([
          { projectId: projectRow.id, name: "Mobile" },
          { projectId: projectRow.id, name: "Web" },
          { projectId: projectRow.id, name: "Brak" },
        ])
        .returning();
      await tx.execute(sql`
        UPDATE team SET discord_role_id = CASE id
          WHEN ${mappedTeam.id} THEN ${` ${SNOWFLAKE} `}
          WHEN ${freeText.id} THEN 'rola mobilna'
        END
        WHERE project_id = ${projectRow.id}`);
      const [roleRow] = await tx
        .insert(roleDefinition)
        .values({ scope: "section", name: "Rola z Discorda" })
        .returning();
      await tx.execute(
        sql`UPDATE role_definition SET discord_role_id = ${OTHER} WHERE id = ${roleRow.id}`,
      );

      for (const statement of customBlock()) {
        await tx.execute(sql.raw(statement));
      }

      return {
        mapped: mappedTeam,
        role: roleRow,
        rules: await tx
          .select()
          .from(accessRule)
          .where(eq(accessRule.provider, "discord")),
        targets: await tx.select().from(accessTarget),
      };
    });

    expect(
      rules
        .filter(({ targetId }) => [SNOWFLAKE, OTHER].includes(targetId))
        .map(({ subjectType, subjectId, targetKind, targetId }) => ({
          subjectType,
          subjectId,
          targetKind,
          targetId,
        }))
        .toSorted((a, b) => a.targetId.localeCompare(b.targetId)),
    ).toEqual([
      {
        subjectType: "team",
        subjectId: mapped.id,
        targetKind: "discord_role",
        targetId: SNOWFLAKE,
      },
      {
        subjectType: "role_definition",
        subjectId: role.id,
        targetKind: "discord_role",
        targetId: OTHER,
      },
    ]);
    expect(
      targets
        .map(({ externalId }) => externalId)
        .filter((externalId) => [SNOWFLAKE, OTHER].includes(externalId))
        .toSorted(),
    ).toEqual([SNOWFLAKE, OTHER]);
  });

  it("shares one role between a team and a role, and keeps what exists", async () => {
    const { rules, targets } = await withRollback(async (tx) => {
      await tx.execute(sql`ALTER TABLE team ADD COLUMN discord_role_id text`);
      await tx.execute(
        sql`ALTER TABLE role_definition ADD COLUMN discord_role_id text`,
      );
      const [projectRow] = await tx
        .insert(project)
        .values({ name: "Migracja 2", slug: `migracja2-${Date.now()}` })
        .returning();
      const [teamRow] = await tx
        .insert(team)
        .values({ projectId: projectRow.id, name: "Mobile" })
        .returning();
      const [roleRow] = await tx
        .insert(roleDefinition)
        .values({ scope: "section", name: "Rola wspólna" })
        .returning();
      await tx.execute(
        sql`UPDATE team SET discord_role_id = ${SNOWFLAKE} WHERE id = ${teamRow.id}`,
      );
      await tx.execute(
        sql`UPDATE role_definition SET discord_role_id = ${SNOWFLAKE} WHERE id = ${roleRow.id}`,
      );
      // Already configured by hand: the same rule and a scanned target.
      await tx.insert(accessRule).values({
        provider: "discord",
        subjectType: "team",
        subjectId: teamRow.id,
        targetKind: "discord_role",
        targetId: SNOWFLAKE,
        targetLabel: "Ręczna reguła",
      });
      await tx.insert(accessTarget).values({
        provider: "discord",
        kind: "discord_role",
        externalId: SNOWFLAKE,
        label: "Zachowana nazwa",
      });

      for (const statement of customBlock()) {
        await tx.execute(sql.raw(statement));
      }

      return {
        rules: await tx
          .select()
          .from(accessRule)
          .where(eq(accessRule.targetId, SNOWFLAKE)),
        targets: await tx
          .select()
          .from(accessTarget)
          .where(eq(accessTarget.externalId, SNOWFLAKE)),
      };
    });

    expect(rules.map(({ subjectType }) => subjectType).toSorted()).toEqual([
      "role_definition",
      "team",
    ]);
    expect(
      rules.find(({ subjectType }) => subjectType === "team")?.targetLabel,
    ).toBe("Ręczna reguła");
    expect(targets.map(({ label }) => label)).toEqual(["Zachowana nazwa"]);
  });
});
