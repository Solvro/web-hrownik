import type {
  OperationDecision,
  OperationDecisions,
} from "@/lib/authorization/decisions";

export interface AssignmentRow {
  memberId?: string;
  roleDefinitionId: string;
  boardTermId?: string | null;
  endedAt?: Date | string | null;
}

export type AssignmentDecisions = OperationDecisions<
  "change" | "end" | "remove" | "startDate" | "reactivate" | "target"
>;

export interface RoleAssignmentAccess {
  actorId: string;
  assignableRoleIds: string[];
  selfAssignableRoleIds: string[];
  availableTermIds: string[];
  decisions: Partial<Record<string, AssignmentDecisions>>;
}

export interface RoleSettingsAccess {
  roles: Partial<Record<string, OperationDecision>>;
  groups: Partial<Record<string, OperationDecisions<"update" | "remove">>>;
  attachableGroupIds: string[];
  editableGrantKeys: Partial<Record<string, string[]>>;
  rolePermissionCounts: Partial<Record<string, number>>;
}

/**
 * Matches an original form row to its server decisions. Dates themselves are not identity.
 * Section/project/team IDs are omitted because hierarchy decisions depend only on
 * recipient, role, board term and whether the assignment has ended. Equal keys
 * therefore have equal decisions even when the underlying assignments differ.
 */
export function assignmentKey(row: AssignmentRow): string {
  return JSON.stringify([
    row.memberId ?? "",
    row.roleDefinitionId,
    row.boardTermId ?? null,
    row.endedAt != null && row.endedAt !== "",
  ]);
}

/** Selects a server-computed option list for a dynamically selected recipient. */
export function allowedRoleIds(
  access: RoleAssignmentAccess,
  memberId?: string,
): string[] {
  return memberId === access.actorId
    ? access.selfAssignableRoleIds
    : access.assignableRoleIds;
}

const missingDecision: OperationDecision = {
  allowed: false,
  reason: "Odśwież stronę, aby sprawdzić dostępne operacje.",
};
const newAssignmentDecisions: AssignmentDecisions = {
  change: { allowed: true },
  target: { allowed: true },
  end: { allowed: true },
  remove: { allowed: true },
  startDate: { allowed: true },
  reactivate: { allowed: true },
};
const missingAssignmentDecisions: AssignmentDecisions = {
  change: missingDecision,
  target: missingDecision,
  end: missingDecision,
  remove: missingDecision,
  startDate: missingDecision,
  reactivate: missingDecision,
};

/** Looks up a decision for an original row. Empty drafts have no existing assignment to protect. */
export function assignmentDecisions(
  access: RoleAssignmentAccess,
  row: AssignmentRow,
): AssignmentDecisions {
  return row.roleDefinitionId === ""
    ? newAssignmentDecisions
    : (access.decisions[assignmentKey(row)] ?? missingAssignmentDecisions);
}
