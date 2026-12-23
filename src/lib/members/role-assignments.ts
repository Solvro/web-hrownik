import { inArray } from "drizzle-orm";
import type * as z from "zod";

import type { DatabaseExecutor } from "@/db";
import { roleDefinition } from "@/db/schema/roles";
import { parseFormDate } from "@/lib/form-dates";
import { OperationError } from "@/lib/operation-error";
import type { roleAssignmentFieldSchema } from "@/lib/schemas/members";

import type { NewMemberRoleAssignment } from "./create-member";

export type RoleAssignmentField = z.infer<typeof roleAssignmentFieldSchema>;

function requireTarget(
  value: string | undefined,
  message: string,
  field: string,
): string {
  if (value === undefined || value === "") {
    throw new OperationError("invalid", message, field);
  }
  return value;
}

/**
 * Where a role of the given scope is held. Exactly the column matching the
 * scope is set; anything else the form still carries is dropped.
 */
export function resolveRoleTarget(
  scope: (typeof roleDefinition.$inferSelect)["scope"],
  target: Pick<RoleAssignmentField, "boardTermId" | "sectionId" | "projectId">,
): {
  boardTermId: string | null;
  sectionId: string | null;
  projectId: string | null;
} {
  const none = { boardTermId: null, sectionId: null, projectId: null };
  switch (scope) {
    case "board": {
      const message = "Rola zarządowa wymaga wskazania kadencji.";
      return {
        ...none,
        boardTermId: requireTarget(target.boardTermId, message, "boardTermId"),
      };
    }
    case "section": {
      const message = "Rola w sekcji wymaga wskazania sekcji.";
      return {
        ...none,
        sectionId: requireTarget(target.sectionId, message, "sectionId"),
      };
    }
    case "project": {
      const message = "Rola projektowa wymaga wskazania projektu.";
      return {
        ...none,
        projectId: requireTarget(target.projectId, message, "projectId"),
      };
    }
    case "project_team": {
      throw new OperationError(
        "invalid",
        "Role w zespołach są zarządzane przy zespole.",
      );
    }
  }
}

/**
 * Validates role assignments entered on the member form (organizational
 * roles only — project roles live with the project) and turns them into
 * rows.
 *
 * The edit form sends back every role the member has. Section roles without a
 * section used to be accepted, so one they already have must not block saving
 * the rest of the profile; `withoutSection` counts them per role definition.
 */
export async function resolveMemberRoleAssignments(
  executor: DatabaseExecutor,
  fields: readonly RoleAssignmentField[],
  withoutSection: ReadonlyMap<string, number> = new Map(),
): Promise<NewMemberRoleAssignment[]> {
  // Only as many such rows as the member already has, so none can be added.
  const allowance = new Map(withoutSection);
  if (fields.length === 0) {
    return [];
  }
  const definitions = await executor.query.roleDefinition.findMany({
    where: inArray(
      roleDefinition.id,
      fields.map((role) => role.roleDefinitionId),
    ),
  });
  const definitionById = new Map(definitions.map((role) => [role.id, role]));
  return fields.map((role) => {
    const definition = definitionById.get(role.roleDefinitionId);
    if (definition === undefined) {
      throw new OperationError("not_found", "Nie znaleziono wybranej roli.");
    }
    if (definition.scope === "project_team" || definition.scope === "project") {
      throw new OperationError(
        "invalid",
        "Role projektowe są zarządzane przy projekcie.",
      );
    }
    const isKnownWithoutSection =
      definition.scope === "section" &&
      (role.sectionId === undefined || role.sectionId === "") &&
      (allowance.get(definition.id) ?? 0) > 0;
    if (isKnownWithoutSection) {
      allowance.set(definition.id, (allowance.get(definition.id) ?? 0) - 1);
    }
    return {
      roleDefinitionId: role.roleDefinitionId,
      ...(isKnownWithoutSection
        ? { boardTermId: null, sectionId: null, projectId: null }
        : resolveRoleTarget(definition.scope, role)),
      startedAt: parseFormDate(role.startedAt) ?? new Date(),
      endedAt: parseFormDate(role.endedAt),
    };
  });
}
