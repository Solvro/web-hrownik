import { and, eq, isNull, ne } from "drizzle-orm";

import type { Transaction } from "@/db";
import { db } from "@/db";
import { boardTerm } from "@/db/schema/boards";
import { member } from "@/db/schema/members";
import { project } from "@/db/schema/projects";
import { roleAssignment, roleDefinition } from "@/db/schema/roles";
import { section } from "@/db/schema/sections";
import type { PreparedChange } from "@/lib/access/prepared-change";
import type { Actor } from "@/lib/actor";
import { assertActorCan } from "@/lib/actor";
import { parseFormDate, toFormDate } from "@/lib/form-dates";
import { resolveRoleTarget } from "@/lib/members/role-assignments";
import { OperationError } from "@/lib/operation-error";
import { can } from "@/lib/permissions";
import { assertCanManageProject } from "@/lib/projects/authorize";
import {
  ROLE_HIERARCHY_DENIED,
  assertNotHigherMember,
  computeAuthority,
  isUpcomingTerm,
  snapshot,
} from "@/lib/roles/hierarchy";
import {
  ROLE_ALREADY_HELD_MESSAGE,
  UPCOMING_TERM_DENIED,
} from "@/lib/roles/messages";
import type {
  RoleAssignmentDates,
  RoleAssignmentDraft,
} from "@/lib/schemas/roles";
import {
  roleAssignmentDatesSchema,
  roleAssignmentDraftSchema,
} from "@/lib/schemas/roles";

type RoleAssignmentRow = typeof roleAssignment.$inferSelect;
type RoleHolding = Pick<
  RoleAssignmentRow,
  "memberId" | "roleDefinitionId" | "boardTermId" | "sectionId" | "projectId"
>;

export function assertCanWriteRoles(actor: Actor): void {
  assertActorCan(
    actor,
    "roles",
    "write",
    "Tylko zarząd może zarządzać rolami.",
  );
}

/** Project roles belong to the project's leads; all others to role managers. */
function assertCanManageAssignment(actor: Actor, projectId: string | null) {
  if (projectId === null) {
    assertCanWriteRoles(actor);
  } else {
    assertCanManageProject(actor, projectId);
  }
}

function assertFound(row: unknown, message: string) {
  if (row === undefined) {
    throw new OperationError("not_found", message);
  }
}

async function assertMemberAndTargetExist(tx: Transaction, row: RoleHolding) {
  assertFound(
    await tx.query.member.findFirst({ where: eq(member.id, row.memberId) }),
    "Nie znaleziono członka.",
  );
  if (row.boardTermId !== null) {
    assertFound(
      await tx.query.boardTerm.findFirst({
        where: eq(boardTerm.id, row.boardTermId),
      }),
      "Nie znaleziono kadencji zarządu.",
    );
  }
  if (row.sectionId !== null) {
    assertFound(
      await tx.query.section.findFirst({
        where: eq(section.id, row.sectionId),
      }),
      "Nie znaleziono sekcji.",
    );
  }
  if (row.projectId !== null) {
    assertFound(
      await tx.query.project.findFirst({
        where: eq(project.id, row.projectId),
      }),
      "Nie znaleziono projektu.",
    );
  }
}

/** The database allows duplicates, so a repeated call must be caught here. */
async function assertNotHeldAlready(
  tx: Transaction,
  actor: Actor,
  row: RoleHolding,
  exceptId?: string,
) {
  const duplicate = await tx.query.roleAssignment.findFirst({
    columns: { id: true },
    where: and(
      eq(roleAssignment.memberId, row.memberId),
      eq(roleAssignment.roleDefinitionId, row.roleDefinitionId),
      row.boardTermId === null
        ? isNull(roleAssignment.boardTermId)
        : eq(roleAssignment.boardTermId, row.boardTermId),
      row.sectionId === null
        ? isNull(roleAssignment.sectionId)
        : eq(roleAssignment.sectionId, row.sectionId),
      row.projectId === null
        ? isNull(roleAssignment.projectId)
        : eq(roleAssignment.projectId, row.projectId),
      isNull(roleAssignment.endedAt),
      exceptId === undefined ? undefined : ne(roleAssignment.id, exceptId),
    ),
  });
  if (duplicate !== undefined) {
    // The hierarchy guard runs after the mutation; keep its answer first.
    const { memberId } = actor.permissions;
    const authority = computeAuthority(await snapshot(tx), memberId);
    const target = { targetMemberId: row.memberId };
    if (!authority.canManageRole(row.roleDefinitionId, target)) {
      throw new OperationError("forbidden", ROLE_HIERARCHY_DENIED);
    }
    throw new OperationError(
      "conflict",
      ROLE_ALREADY_HELD_MESSAGE,
      "roleDefinitionId",
    );
  }
}

async function assertCanChangeTerm(
  tx: Transaction,
  actor: Actor,
  boardTermId: string | null,
) {
  if (boardTermId === null) {
    return;
  }
  const state = await snapshot(tx);
  if (
    isUpcomingTerm(state, boardTermId, new Date()) &&
    !computeAuthority(state, actor.permissions.memberId).isTop
  ) {
    throw new OperationError("forbidden", UPCOMING_TERM_DENIED);
  }
}

/**
 * Board and section roles are about the person, so nobody changes those of a
 * higher one. Project roles are about the project: its leads staff anyone.
 */
async function assertCanChangeOrganisationalRole(
  tx: Transaction,
  actor: Actor,
  row: Pick<RoleHolding, "memberId" | "projectId">,
) {
  if (row.projectId === null) {
    await assertNotHigherMember(tx, actor.permissions.memberId, row.memberId);
  }
}

/** Assigns a board, section or project role. */
export async function prepareAssignRole(
  actor: Actor,
  memberId: string,
  input: RoleAssignmentDraft,
): Promise<PreparedChange<RoleAssignmentRow>> {
  // Without a project only role managers may go on; say so before anything else.
  if ((input.projectId ?? "") === "") {
    assertCanWriteRoles(actor);
  }
  const values = roleAssignmentDraftSchema.parse(input);
  const role = await db.query.roleDefinition.findFirst({
    where: eq(roleDefinition.id, values.roleDefinitionId),
  });
  if (role === undefined) {
    throw new OperationError(
      "not_found",
      "Nie znaleziono roli.",
      "roleDefinitionId",
    );
  }
  const target = resolveRoleTarget(role.scope, values);
  assertCanManageAssignment(actor, target.projectId);

  const row = {
    memberId,
    roleDefinitionId: role.id,
    ...target,
    startedAt: parseFormDate(values.startedAt) ?? new Date(),
    endedAt: parseFormDate(values.endedAt),
  };
  return {
    actor,
    origin: "role.assign",
    memberIds: [memberId],
    mutate: async (tx) => {
      await assertCanChangeOrganisationalRole(tx, actor, row);
      await assertMemberAndTargetExist(tx, row);
      if (row.endedAt === null) {
        await assertNotHeldAlready(tx, actor, row);
      }
      const [created] = await tx.insert(roleAssignment).values(row).returning();
      return created;
    },
  };
}

async function requireAssignment(
  executor: typeof db | Transaction,
  roleAssignmentId: string,
): Promise<RoleAssignmentRow> {
  const assignment = await executor.query.roleAssignment.findFirst({
    where: eq(roleAssignment.id, roleAssignmentId),
  });
  if (assignment === undefined) {
    throw new OperationError("not_found", "Nie znaleziono przypisania roli.");
  }
  return assignment;
}

async function setDates(
  tx: Transaction,
  roleAssignmentId: string,
  dates: { startedAt?: Date; endedAt?: Date | null },
): Promise<RoleAssignmentRow> {
  const [updated] = await tx
    .update(roleAssignment)
    .set(dates)
    .where(eq(roleAssignment.id, roleAssignmentId))
    .returning();
  return updated;
}

/**
 * A role withdrawn before it started is stored as starting on the day it
 * ended: an end before the start would make the member's form unsavable.
 */
function startOfEndedRole(startedAt: Date, endedAt: Date): Date {
  return startedAt > endedAt && toFormDate(startedAt) !== toFormDate(endedAt)
    ? endedAt
    : startedAt;
}

/** Ends an active role now. */
export async function prepareEndRoleAssignment(
  actor: Actor,
  roleAssignmentId: string,
): Promise<PreparedChange<RoleAssignmentRow>> {
  const assignment = await requireAssignment(db, roleAssignmentId);
  // Role managers end any role here; a project's leads also its roles.
  if (!can(actor.permissions, "roles", "write")) {
    assertCanManageAssignment(actor, assignment.projectId);
  }
  return {
    actor,
    origin: "role.end",
    memberIds: [assignment.memberId],
    mutate: async (tx) => {
      const current = await requireAssignment(tx, roleAssignmentId);
      await assertCanChangeOrganisationalRole(tx, actor, current);
      if (current.endedAt !== null) {
        throw new OperationError("conflict", "Ta rola jest już zakończona.");
      }
      const now = new Date();
      return setDates(tx, roleAssignmentId, {
        startedAt: startOfEndedRole(current.startedAt, now),
        endedAt: now,
      });
    },
  };
}

/** A form date as a timestamp; the same day keeps the stored time. */
function changedDate(next: string, current: Date | null): Date | null {
  return current !== null && next === toFormDate(current)
    ? current
    : parseFormDate(next);
}

/**
 * Changes the dates of one assignment: an end date ends the role, an empty one
 * reopens it. Omitted dates stay unchanged.
 */
export async function prepareUpdateRoleAssignment(
  actor: Actor,
  roleAssignmentId: string,
  input: RoleAssignmentDates,
): Promise<PreparedChange<RoleAssignmentRow>> {
  const values = roleAssignmentDatesSchema.parse(input);
  const assignment = await requireAssignment(db, roleAssignmentId);
  assertCanManageAssignment(actor, assignment.projectId);

  return {
    actor,
    origin: "role.update",
    memberIds: [assignment.memberId],
    mutate: async (tx) => {
      const current = await requireAssignment(tx, roleAssignmentId);
      await assertCanChangeOrganisationalRole(tx, actor, current);
      const startedAt =
        values.startedAt === undefined
          ? current.startedAt
          : (changedDate(values.startedAt, current.startedAt) ??
            current.startedAt);
      const endedAt =
        values.endedAt === undefined
          ? current.endedAt
          : changedDate(values.endedAt, current.endedAt);
      // Days, not times: a role can end on the day it started. A role that
      // hasn't started yet (e.g. in the next board term) may be withdrawn
      // before its start; it then never applied.
      const withdrawn =
        endedAt !== null &&
        startedAt > new Date() &&
        values.startedAt === undefined;
      // Withdrawing happens now; an earlier day would rewrite history.
      if (withdrawn && toFormDate(endedAt) !== toFormDate(new Date())) {
        throw new OperationError(
          "invalid",
          "Rolę, która jeszcze się nie zaczęła, wycofasz tylko z dzisiejszą datą końca.",
          "endedAt",
        );
      }
      if (
        endedAt !== null &&
        !withdrawn &&
        toFormDate(endedAt) < toFormDate(startedAt)
      ) {
        throw new OperationError(
          "invalid",
          "Data końca nie może być wcześniejsza niż data początku.",
          "endedAt",
        );
      }
      if (endedAt === null && current.endedAt !== null) {
        await assertNotHeldAlready(tx, actor, current, current.id);
      }
      // The hierarchy guard doesn't look at start dates.
      if (
        current.endedAt === null &&
        startedAt.getTime() !== current.startedAt.getTime()
      ) {
        await assertCanChangeTerm(tx, actor, current.boardTermId);
      }
      return setDates(tx, roleAssignmentId, {
        startedAt:
          endedAt === null ? startedAt : startOfEndedRole(startedAt, endedAt),
        endedAt,
      });
    },
  };
}
