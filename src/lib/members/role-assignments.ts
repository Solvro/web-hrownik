import { inArray } from "drizzle-orm";
import type * as z from "zod";

import type { DatabaseExecutor } from "@/db";
import { roleDefinition } from "@/db/schema/roles";
import type { roleAssignmentFieldSchema } from "@/lib/schemas/members";

import type { NewMemberRoleAssignment } from "./create-member";

export type RoleAssignmentField = z.infer<typeof roleAssignmentFieldSchema>;

/** Form dates are local calendar days. */
export function parseFormDate(value: string | undefined): Date | null {
  if (value === undefined || value === "") {
    return null;
  }
  return new Date(`${value}T00:00:00`);
}

/**
 * Validates role assignments entered on the member form (organizational
 * roles only — project roles live with the project) and turns them into
 * rows.
 */
export async function resolveMemberRoleAssignments(
  executor: DatabaseExecutor,
  fields: readonly RoleAssignmentField[],
): Promise<NewMemberRoleAssignment[]> {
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
      throw new Error("Nie znaleziono wybranej roli.");
    }
    if (definition.scope === "project_team" || definition.scope === "project") {
      throw new Error("Role projektowe są zarządzane przy projekcie.");
    }
    if (
      definition.scope === "board" &&
      (role.boardTermId === undefined || role.boardTermId === "")
    ) {
      throw new Error("Rola zarządowa wymaga wskazania kadencji.");
    }
    return {
      roleDefinitionId: role.roleDefinitionId,
      boardTermId: definition.scope === "board" ? role.boardTermId : null,
      sectionId:
        definition.scope === "section" ? (role.sectionId ?? null) : null,
      projectId: null,
      startedAt: parseFormDate(role.startedAt) ?? new Date(),
      endedAt: parseFormDate(role.endedAt),
    };
  });
}
