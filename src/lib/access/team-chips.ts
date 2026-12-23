import { and, eq, inArray } from "drizzle-orm";

import { db } from "@/db";
import { accessRule, accessTarget } from "@/db/schema/access";
import { team } from "@/db/schema/projects";

export interface TeamTargetChip {
  state: "ok" | "missing" | "deleted" | "unmapped";
  ruleId: string | null;
  targetId: string | null;
  label: string | null;
}

/**
 * The platform target (GitHub team, Discord role) each HRownik team of a
 * project is mapped to: whether it exists, was deleted on the platform, is
 * unknown to the catalogue, or no rule maps it.
 */
export async function loadTeamTargetChips(
  projectId: string,
  provider: "github" | "discord",
  targetKind: "github_team" | "discord_role",
): Promise<Record<string, TeamTargetChip>> {
  const teams = await db
    .select({ id: team.id })
    .from(team)
    .where(eq(team.projectId, projectId));
  if (teams.length === 0) {
    return {};
  }
  const [rules, targets] = await Promise.all([
    db
      .select()
      .from(accessRule)
      .where(
        and(
          eq(accessRule.provider, provider),
          eq(accessRule.subjectType, "team"),
          eq(accessRule.targetKind, targetKind),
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
          eq(accessTarget.provider, provider),
          eq(accessTarget.kind, targetKind),
        ),
      ),
  ]);
  const byExternalId = new Map(targets.map((row) => [row.externalId, row]));
  return Object.fromEntries(
    teams.map(({ id }): [string, TeamTargetChip] => {
      const rule = rules.find(({ subjectId }) => subjectId === id);
      if (rule === undefined) {
        return [
          id,
          { state: "unmapped", ruleId: null, targetId: null, label: null },
        ];
      }
      const target = byExternalId.get(rule.targetId);
      let state: TeamTargetChip["state"] = "ok";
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
        },
      ];
    }),
  );
}
