import { and, eq, inArray } from "drizzle-orm";

import type { DatabaseExecutor } from "@/db";
import { db } from "@/db";
import { accessRule, accessTarget } from "@/db/schema/access";
import { project, team } from "@/db/schema/projects";
import type { OrgTeam } from "@/lib/integrations/github-org";
import { createOrgTeam, listOrgTeams } from "@/lib/integrations/github-org";
import { OperationError } from "@/lib/operation-error";

import { recordAccessEvent } from "./audit";
import {
  RESERVED_TEAM_NAME_MESSAGE,
  isReservedTeamName,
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

interface GithubTeamRef {
  id: number;
  name: string;
}

/** A HRownik team together with what its GitHub name is made of. */
interface TeamWithProject {
  id: string;
  name: string;
  projectId: string;
  project: { slug: string };
}

const existingMessage = (name: string) =>
  `Zespół ${name} już istnieje na GitHubie, przypisz go w mapowaniach.`;

const unmappedMessage = (name: string) =>
  `Zespół ${name} istnieje na GitHubie, ale nie jest przypisany. Przypisz go w Ustawienia → GitHub → Zespoły.`;

/**
 * Creates the planned teams that don't exist yet; returns all by slug and the
 * slugs this very call created.
 */
async function createTeams(
  plan: readonly ProjectTeamPlan[],
  actorMemberId: string,
) {
  const live = await listOrgTeams();
  const teams = new Map<string, GithubTeamRef>(
    live.map((row) => [row.slug, row]),
  );
  const createdSlugs = new Set<string>();
  for (const item of missingProjectTeams(plan, teams.keys())) {
    const created = await createOrgTeam({
      name: item.name,
      parentTeamId:
        item.parentName === null ? undefined : teams.get(item.parentName)?.id,
      privacy: "closed",
    });
    teams.set(created.slug, created);
    if (!created.alreadyDone) {
      createdSlugs.add(created.slug);
    }
    await recordTeam(created, actorMemberId);
  }
  return { teams, createdSlugs };
}

/** Refuses a GitHub team that another project's rules already point at. */
async function assertNotForeignTeam(
  executor: DatabaseExecutor,
  target: GithubTeamRef,
  projectId: string,
) {
  const rules = await executor
    .select({
      subjectType: accessRule.subjectType,
      subjectId: accessRule.subjectId,
      teamProjectId: team.projectId,
    })
    .from(accessRule)
    .leftJoin(team, eq(team.id, accessRule.subjectId))
    .where(
      and(
        eq(accessRule.provider, "github"),
        eq(accessRule.targetKind, "github_team"),
        eq(accessRule.targetId, String(target.id)),
        inArray(accessRule.subjectType, ["team", "project", "project_leads"]),
      ),
    );
  const others = rules.flatMap((rule) => {
    const owner =
      rule.subjectType === "team" ? rule.teamProjectId : rule.subjectId;
    return owner === null || owner === projectId ? [] : [owner];
  });
  if (others.length === 0) {
    return;
  }
  const [other] = await executor
    .select({ name: project.name })
    .from(project)
    .where(inArray(project.id, others))
    .limit(1);
  // Rules of a deleted project no longer count.
  if ((other as typeof other | undefined) !== undefined) {
    throw new OperationError(
      "conflict",
      `Zespół ${target.name} na GitHubie jest już przypisany do projektu „${other.name}”. Sprawdź mapowania.`,
    );
  }
}

function isUniqueViolation(error: unknown): boolean {
  const cause = error instanceof Error ? error.cause : undefined;
  return (
    typeof cause === "object" &&
    cause !== null &&
    "code" in cause &&
    cause.code === "23505"
  );
}

/**
 * Maps a HRownik team or a project's leaders to a GitHub team, unless they
 * are mapped somewhere already. Nothing changes on GitHub: the difference
 * shows up as a discrepancy.
 */
async function mapOnce(
  subject: { type: "team" | "project_leads"; id: string },
  target: GithubTeamRef,
  projectId: string,
  actorMemberId: string,
) {
  try {
    await db.transaction(async (tx) => {
      const existing = await tx
        .select({ id: accessRule.id })
        .from(accessRule)
        .where(
          and(
            eq(accessRule.provider, "github"),
            eq(accessRule.subjectType, subject.type),
            eq(accessRule.subjectId, subject.id),
            eq(accessRule.targetKind, "github_team"),
          ),
        )
        .limit(1);
      if (existing.length > 0) {
        return;
      }
      await assertNotForeignTeam(tx, target, projectId);
      await insertAccessRule(
        tx,
        {
          provider: "github",
          subjectType: subject.type,
          subjectId: subject.id,
          statuses: null,
          targetKind: "github_team",
          targetId: String(target.id),
          targetLabel: target.name,
          accessLevel: "member",
        },
        actorMemberId,
      );
    });
  } catch (error) {
    // Someone else mapped the same pair at the same moment.
    if (!isUniqueViolation(error)) {
      throw error;
    }
  }
}

/** For the automatic flow: the teams exist by now, so a failure is reported. */
async function tryMap(
  ...arguments_: Parameters<typeof mapOnce>
): Promise<string[]> {
  try {
    await mapOnce(...arguments_);
    return [];
  } catch (error) {
    console.warn("[access] mapping a GitHub team failed:", error);
    return [unmappedMessage(arguments_[1].name)];
  }
}

/**
 * Creates the conventional teams (`<slug>`, `<slug>-<team>`, `<slug>-leads`)
 * of a project that don't exist yet, parents first, and maps its leaders.
 * With `mapExisting` (a deliberate click on the tool) an older leaders' team
 * is mapped too; otherwise only one created by this call. Returns what the
 * user still has to do.
 */
export async function createProjectGithubTeams(
  projectRow: { id: string; slug: string },
  actorMemberId: string,
  { mapExisting = false }: { mapExisting?: boolean } = {},
): Promise<string[]> {
  const teams = await db.query.team.findMany({
    where: eq(team.projectId, projectRow.id),
  });
  const plan = planProjectTeams(projectRow, teams);
  const { teams: bySlug, createdSlugs } = await createTeams(
    plan,
    actorMemberId,
  );
  const leadsPlan = plan.find(({ kind }) => kind === "leads");
  const slug = toTeamSlug(leadsPlan?.name ?? "");
  const leads = bySlug.get(slug);
  if (leads === undefined) {
    return [];
  }
  const subject = { type: "project_leads", id: projectRow.id } as const;
  if (mapExisting) {
    await mapOnce(subject, leads, projectRow.id, actorMemberId);
    return [];
  }
  return createdSlugs.has(slug)
    ? tryMap(subject, leads, projectRow.id, actorMemberId)
    : [existingMessage(leads.name)];
}

/** The conventional GitHub name of one team, refusing ambiguous names. */
async function planOwnTeam(teamRow: TeamWithProject) {
  if (isReservedTeamName(teamRow.name)) {
    throw new OperationError("conflict", RESERVED_TEAM_NAME_MESSAGE);
  }
  const siblings = await db.query.team.findMany({
    where: eq(team.projectId, teamRow.projectId),
  });
  const ownSlug = toTeamSlug(teamRow.name);
  if (
    siblings.some(
      (row) => row.id !== teamRow.id && toTeamSlug(row.name) === ownSlug,
    )
  ) {
    throw new OperationError(
      "conflict",
      "Inny zespół tego projektu ma tę samą nazwę po przekształceniu na adres GitHuba. Zmień nazwę zespołu.",
    );
  }
  const plan = planProjectTeams(teamRow.project, [teamRow]).filter(
    ({ kind }) => kind !== "leads",
  );
  const own = plan.find(({ teamId }) => teamId === teamRow.id);
  return { plan, slug: toTeamSlug(own?.name ?? "") };
}

/**
 * Creates the GitHub team conventionally named after one HRownik team (and
 * the project's parent team when missing). An existing team of that name is
 * reused; `created` tells the two apart.
 */
export async function createGithubTeamFor(
  teamRow: TeamWithProject,
  actorMemberId: string,
): Promise<{ id: string; label: string; created: boolean }> {
  const { plan, slug } = await planOwnTeam(teamRow);
  const { teams, createdSlugs } = await createTeams(plan, actorMemberId);
  const found = teams.get(slug);
  if (found === undefined) {
    throw new Error("Nie udało się utworzyć zespołu na GitHubie.");
  }
  return {
    id: String(found.id),
    label: found.name,
    created: createdSlugs.has(slug),
  };
}

/**
 * Creates a new HRownik team's GitHub team and maps the team to it, but never
 * to one that existed before. Returns what the user still has to do.
 */
export async function createMappedGithubTeam(
  teamRow: TeamWithProject,
  actorMemberId: string,
): Promise<string[]> {
  if (isReservedTeamName(teamRow.name)) {
    return [RESERVED_TEAM_NAME_MESSAGE];
  }
  const found = await createGithubTeamFor(teamRow, actorMemberId);
  return found.created
    ? tryMap(
        { type: "team", id: teamRow.id },
        { id: Number(found.id), name: found.label },
        teamRow.projectId,
        actorMemberId,
      )
    : [existingMessage(found.label)];
}

/** „Przypisz zespół": maps a team to its already existing conventional one. */
export async function mapExistingGithubTeam(
  teamRow: TeamWithProject,
  actorMemberId: string,
): Promise<void> {
  const { slug } = await planOwnTeam(teamRow);
  const live = await listOrgTeams();
  const found = live.find((row) => row.slug === slug);
  if (found === undefined) {
    throw new OperationError(
      "not_found",
      "Nie znaleziono zespołu na GitHubie.",
    );
  }
  await mapOnce(
    { type: "team", id: teamRow.id },
    found,
    teamRow.projectId,
    actorMemberId,
  );
}
