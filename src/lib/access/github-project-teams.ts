import { and, eq } from "drizzle-orm";

import { db } from "@/db";
import { accessRule, accessTarget } from "@/db/schema/access";
import { team } from "@/db/schema/projects";
import type { OrgTeam } from "@/lib/integrations/github-org";
import { createOrgTeam, listOrgTeams } from "@/lib/integrations/github-org";

import { recordAccessEvent } from "./audit";
import {
  missingProjectTeams,
  planProjectTeams,
  toTeamSlug,
} from "./github-conventions";
import type { ProjectTeamPlan } from "./github-conventions";
import { insertAccessRule } from "./rules";

/** Keeps the target catalogue in step with a team created from HRownik. */
export async function recordTeam(created: OrgTeam, actorMemberId: string) {
  const values = {
    label: created.name,
    parentExternalId:
      created.parentId === null ? null : String(created.parentId),
    metadata: {
      slug: created.slug,
      nodeId: created.nodeId,
      privacy: created.privacy,
    },
    seenAt: new Date(),
    deletedAt: null,
  };
  await db.transaction(async (tx) => {
    await tx
      .insert(accessTarget)
      .values({
        provider: "github",
        kind: "github_team",
        externalId: String(created.id),
        manageable: true,
        ...values,
      })
      .onConflictDoUpdate({
        target: [
          accessTarget.provider,
          accessTarget.kind,
          accessTarget.externalId,
        ],
        set: values,
      });
    await recordAccessEvent(tx, {
      provider: "github",
      action: "create_team",
      targetKind: "github_team",
      targetId: String(created.id),
      subjectSnapshot: { memberName: null, account: null },
      detail: created.name,
      triggeredByMemberId: actorMemberId,
    });
  });
}

/** Creates the planned teams that don't exist yet; returns all by slug. */
async function createTeams(
  plan: readonly ProjectTeamPlan[],
  actorMemberId: string,
): Promise<Map<string, { id: number; name: string }>> {
  const live = await listOrgTeams();
  const teams = new Map<string, { id: number; name: string }>(
    live.map((row) => [row.slug, row]),
  );
  for (const item of missingProjectTeams(plan, teams.keys())) {
    const created = await createOrgTeam({
      name: item.name,
      parentTeamId:
        item.parentName === null ? undefined : teams.get(item.parentName)?.id,
      privacy: "closed",
    });
    teams.set(created.slug, created);
    await recordTeam(created, actorMemberId);
  }
  return teams;
}

/**
 * Maps a project's leaders to their GitHub team, unless the board already
 * mapped them somewhere. Nothing changes on GitHub: the difference shows up
 * as a discrepancy.
 */
async function mapLeadsTeam(
  projectId: string,
  leads: { id: number; name: string },
  actorMemberId: string,
) {
  await db.transaction(async (tx) => {
    const existing = await tx
      .select({ id: accessRule.id })
      .from(accessRule)
      .where(
        and(
          eq(accessRule.provider, "github"),
          eq(accessRule.subjectType, "project_leads"),
          eq(accessRule.subjectId, projectId),
          eq(accessRule.targetKind, "github_team"),
        ),
      )
      .limit(1);
    if (existing.length > 0) {
      return;
    }
    await insertAccessRule(
      tx,
      {
        provider: "github",
        subjectType: "project_leads",
        subjectId: projectId,
        statuses: null,
        targetKind: "github_team",
        targetId: String(leads.id),
        targetLabel: leads.name,
        accessLevel: "member",
      },
      actorMemberId,
    );
  });
}

/**
 * Creates the conventional teams (`<slug>`, `<slug>-<team>`, `<slug>-leads`)
 * of a project that don't exist yet, parents first, and maps its leaders.
 */
export async function createProjectGithubTeams(
  project: { id: string; slug: string },
  actorMemberId: string,
): Promise<void> {
  const teams = await db.query.team.findMany({
    where: eq(team.projectId, project.id),
  });
  const plan = planProjectTeams(project, teams);
  const bySlug = await createTeams(plan, actorMemberId);
  const leadsPlan = plan.find(({ kind }) => kind === "leads");
  const leads =
    leadsPlan === undefined
      ? undefined
      : bySlug.get(toTeamSlug(leadsPlan.name));
  if (leads !== undefined) {
    await mapLeadsTeam(project.id, leads, actorMemberId);
  }
}

/**
 * Creates the GitHub team conventionally named after one HRownik team (and
 * the project's parent team when missing). An existing team of that name is
 * reused.
 */
export async function createGithubTeamFor(
  teamRow: {
    id: string;
    name: string;
    projectId: string;
    project: { slug: string };
  },
  actorMemberId: string,
): Promise<{ id: string; label: string }> {
  const siblings = await db.query.team.findMany({
    where: eq(team.projectId, teamRow.projectId),
  });
  const ownSlug = toTeamSlug(teamRow.name);
  if (
    siblings.some(
      (row) => row.id !== teamRow.id && toTeamSlug(row.name) === ownSlug,
    )
  ) {
    throw new Error(
      "Inny zespół tego projektu ma tę samą nazwę po przekształceniu na adres GitHuba. Zmień nazwę zespołu.",
    );
  }
  // `<slug>-leads` is the leaders' team and gets `maintain`.
  if (ownSlug === "leads") {
    throw new Error(
      "Nazwa „leads” jest zajęta przez zespół liderów. Zmień nazwę zespołu.",
    );
  }
  const plan = planProjectTeams(teamRow.project, [teamRow]).filter(
    ({ kind }) => kind !== "leads",
  );
  const bySlug = await createTeams(plan, actorMemberId);
  const expected = plan.find(({ teamId }) => teamId === teamRow.id);
  const found =
    expected === undefined ? undefined : bySlug.get(toTeamSlug(expected.name));
  if (found === undefined) {
    throw new Error("Nie udało się utworzyć zespołu na GitHubie.");
  }
  return { id: String(found.id), label: found.name };
}

/** Creates a new HRownik team's GitHub team and maps the team to it. */
export async function createMappedGithubTeam(
  teamRow: Parameters<typeof createGithubTeamFor>[0],
  actorMemberId: string,
): Promise<void> {
  const created = await createGithubTeamFor(teamRow, actorMemberId);
  await db.transaction(async (tx) => {
    await insertAccessRule(
      tx,
      {
        provider: "github",
        subjectType: "team",
        subjectId: teamRow.id,
        statuses: null,
        targetKind: "github_team",
        targetId: created.id,
        targetLabel: created.label,
        accessLevel: "member",
      },
      actorMemberId,
    );
  });
}
