import { eq } from "drizzle-orm";
import type * as z from "zod";

import type { Transaction } from "@/db";
import { db } from "@/db";
import { member } from "@/db/schema/members";
import { project, team, teamMember } from "@/db/schema/projects";
import { roleDefinition } from "@/db/schema/roles";
import type { PreparedChange } from "@/lib/access/prepared-change";
import type { Actor } from "@/lib/actor";
import { parseFormDate } from "@/lib/form-dates";
import { OperationError } from "@/lib/operation-error";
import {
  ROLE_HIERARCHY_DENIED,
  computeAuthority,
  snapshot,
} from "@/lib/roles/hierarchy";
import { STALE_FORM_MESSAGE } from "@/lib/roles/messages";
import type {
  AddTeamMemberFormValues,
  TeamFormInput,
  TeamMemberDetailsFormValues,
} from "@/lib/schemas/projects";
import {
  addTeamMemberSchema,
  assignProjectMemberToTeamSchema,
  teamFormSchema,
  teamMemberFieldsSchema,
} from "@/lib/schemas/projects";

import { assertCanManageProject } from "./authorize";
import { membershipVersion } from "./membership-version";
import type { TeamMemberRow, TeamRow } from "./mutations";
import {
  assertTeamNameFree,
  assignMemberToTeam,
  deleteTeamRecord,
  insertTeamMember,
  leaveTeam,
  updateTeamMemberRow,
} from "./mutations";

/** A change within a team; the project is needed to refresh its pages. */
export interface PreparedTeamChange<T> {
  project: { id: string; slug: string };
  change: PreparedChange<T>;
}

async function findTeam(teamId: string) {
  const row = await db.query.team.findFirst({
    where: eq(team.id, teamId),
    with: { project: { columns: { id: true, slug: true } } },
  });
  if (row === undefined) {
    throw new OperationError("not_found", "Nie znaleziono zespołu.");
  }
  return row;
}

async function assertMemberExists(memberId: string) {
  const row = await db.query.member.findFirst({
    where: eq(member.id, memberId),
    columns: { id: true },
  });
  if (row === undefined) {
    throw new OperationError("not_found", "Nie znaleziono członka.");
  }
}

async function findMembership(teamMemberId: string) {
  const row = await db.query.teamMember.findFirst({
    where: eq(teamMember.id, teamMemberId),
    with: {
      team: { with: { project: { columns: { id: true, slug: true } } } },
    },
  });
  if (row === undefined) {
    throw new OperationError(
      "not_found",
      "Nie znaleziono członkostwa w zespole.",
    );
  }
  return row;
}

/**
 * Only `project_team` roles belong in a team. The database can't enforce it,
 * and any other role there would grant nothing. A role the actor may not hand
 * out at all is refused for that reason first.
 */
async function assertTeamRole(
  tx: Transaction,
  actor: Actor,
  {
    roleDefinitionId,
    memberId,
  }: { roleDefinitionId: string; memberId: string },
): Promise<void> {
  const role = await tx.query.roleDefinition.findFirst({
    where: eq(roleDefinition.id, roleDefinitionId),
    columns: { scope: true },
  });
  if (role === undefined) {
    throw new OperationError("not_found", "Nie znaleziono roli.");
  }
  if (role.scope === "project_team") {
    return;
  }
  const authority = computeAuthority(
    await snapshot(tx),
    actor.permissions.memberId,
  );
  throw authority.canManageRole(roleDefinitionId, { targetMemberId: memberId })
    ? new OperationError(
        "invalid",
        "Wybrana rola nie jest rolą w zespole projektowym.",
      )
    : new OperationError("forbidden", ROLE_HIERARCHY_DENIED);
}

export async function prepareCreateTeam(
  actor: Actor,
  projectId: string,
  input: TeamFormInput,
): Promise<PreparedTeamChange<TeamRow>> {
  assertCanManageProject(actor, projectId);
  const values = teamFormSchema.parse(input);
  const projectRow = await db.query.project.findFirst({
    where: eq(project.id, projectId),
    columns: { id: true, slug: true },
  });
  if (projectRow === undefined) {
    throw new OperationError("not_found", "Nie znaleziono projektu.");
  }
  return {
    project: projectRow,
    change: {
      actor,
      origin: "team.create",
      mutate: async (tx) => {
        await assertTeamNameFree(tx, projectId, values.name);
        const [created] = await tx
          .insert(team)
          .values({ projectId, ...values })
          .returning();
        return created;
      },
    },
  };
}

export async function prepareUpdateTeam(
  actor: Actor,
  teamId: string,
  input: TeamFormInput,
): Promise<PreparedTeamChange<TeamRow>> {
  const teamRow = await findTeam(teamId);
  assertCanManageProject(actor, teamRow.projectId);
  const values = teamFormSchema.parse(input);
  return {
    project: teamRow.project,
    change: {
      actor,
      origin: "team.update",
      mutate: async (tx) => {
        // Saving an unchanged name must work even if an older team shares it.
        // Fixing only its letter case is fine too.
        if (values.name.toLowerCase() !== teamRow.name.toLowerCase()) {
          await assertTeamNameFree(tx, teamRow.projectId, values.name);
        }
        const updated = await tx
          .update(team)
          .set(values)
          .where(eq(team.id, teamId))
          .returning();
        if (updated.length === 0) {
          throw new OperationError("not_found", "Nie znaleziono zespołu.");
        }
        return updated[0];
      },
    },
  };
}

export async function prepareDeleteTeam(
  actor: Actor,
  teamId: string,
): Promise<PreparedTeamChange<void>> {
  const teamRow = await db.query.team.findFirst({
    where: eq(team.id, teamId),
    with: {
      members: true,
      repositories: true,
      project: { columns: { id: true, slug: true } },
    },
  });
  if (teamRow === undefined) {
    throw new OperationError("not_found", "Nie znaleziono zespołu.");
  }
  assertCanManageProject(actor, teamRow.projectId);
  if (teamRow.members.length > 0 || teamRow.repositories.length > 0) {
    throw new OperationError(
      "conflict",
      "Można usunąć tylko pusty zespół bez członków i repozytoriów.",
    );
  }
  return {
    project: teamRow.project,
    change: {
      actor,
      origin: "team.delete",
      // An empty team grants nobody anything; deleting it only drops its rules.
      memberIds: [],
      mutate: async (tx) => deleteTeamRecord(tx, teamId),
    },
  };
}

export async function prepareAddTeamMember(
  actor: Actor,
  teamId: string,
  input: AddTeamMemberFormValues,
): Promise<PreparedTeamChange<TeamMemberRow>> {
  const { joinedAt, leftAt, ...values } = addTeamMemberSchema.parse(input);
  const teamRow = await findTeam(teamId);
  assertCanManageProject(actor, teamRow.projectId);
  await assertMemberExists(values.memberId);
  return {
    project: teamRow.project,
    change: {
      actor,
      origin: "team.member.add",
      memberIds: [values.memberId],
      mutate: async (tx) => {
        await assertTeamRole(tx, actor, values);
        return insertTeamMember(tx, {
          teamId,
          ...values,
          joinedAt: parseFormDate(joinedAt) ?? new Date(),
          leftAt: parseFormDate(leftAt),
        });
      },
    },
  };
}

/** Adds the member to a team of the project, creating the team if needed. */
export async function prepareAssignProjectMemberToTeam(
  actor: Actor,
  input: z.input<typeof assignProjectMemberToTeamSchema>,
): Promise<PreparedChange<TeamRow>> {
  const values = assignProjectMemberToTeamSchema.parse(input);
  assertCanManageProject(actor, values.projectId);
  await assertMemberExists(values.memberId);
  return {
    actor,
    origin: "team.member.add",
    memberIds: [values.memberId],
    mutate: async (tx) => {
      await assertTeamRole(tx, actor, values);
      return assignMemberToTeam(tx, values);
    },
  };
}

async function assertMembershipUnchanged(
  tx: Transaction,
  teamMemberId: string,
  loadedVersion: string,
): Promise<void> {
  const current = await tx.query.teamMember.findFirst({
    where: eq(teamMember.id, teamMemberId),
  });
  if (current !== undefined && membershipVersion(current) !== loadedVersion) {
    throw new OperationError("conflict", STALE_FORM_MESSAGE);
  }
}

/** Changes only the given fields; a blank `leftAt` resumes the membership. */
export async function prepareUpdateTeamMember(
  actor: Actor,
  teamMemberId: string,
  input: Partial<TeamMemberDetailsFormValues>,
): Promise<PreparedTeamChange<TeamMemberRow>> {
  const values = teamMemberFieldsSchema.partial().parse(input);
  const membership = await findMembership(teamMemberId);
  assertCanManageProject(actor, membership.team.projectId);
  return {
    project: membership.team.project,
    change: {
      actor,
      origin: "team.member.update",
      memberIds: [membership.memberId],
      mutate: async (tx) => {
        const { roleDefinitionId, loadedVersion } = values;
        if (loadedVersion !== undefined) {
          await assertMembershipUnchanged(tx, teamMemberId, loadedVersion);
        }
        // An unchanged role isn't checked, so older rows can still be ended.
        if (
          roleDefinitionId !== undefined &&
          roleDefinitionId !== membership.roleDefinitionId
        ) {
          await assertTeamRole(tx, actor, {
            roleDefinitionId,
            memberId: membership.memberId,
          });
        }
        return updateTeamMemberRow(tx, teamMemberId, {
          roleDefinitionId,
          joinedAt: parseFormDate(values.joinedAt) ?? undefined,
          leftAt:
            values.leftAt === undefined
              ? undefined
              : parseFormDate(values.leftAt),
        });
      },
    },
  };
}

export async function prepareRemoveTeamMember(
  actor: Actor,
  teamMemberId: string,
): Promise<PreparedTeamChange<void>> {
  const membership = await findMembership(teamMemberId);
  assertCanManageProject(actor, membership.team.projectId);
  return {
    project: membership.team.project,
    change: {
      actor,
      origin: "team.member.remove",
      memberIds: [membership.memberId],
      mutate: async (tx) => leaveTeam(tx, teamMemberId),
    },
  };
}
