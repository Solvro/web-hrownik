import { inArray } from "drizzle-orm";
import type * as z from "zod";

import type { DatabaseExecutor } from "@/db";
import { roleDefinition } from "@/db/schema/roles";
import { OperationError } from "@/lib/operation-error";
import type { roleAssignmentFieldSchema } from "@/lib/schemas/members";

import type { NewMemberRoleAssignment } from "./create-member";

export type RoleAssignmentField = z.infer<typeof roleAssignmentFieldSchema>;

/** The inverse of `parseFormDate`. */
export function toFormDate(date: Date): string {
  const part = (value: number) => String(value).padStart(2, "0");
  return `${String(date.getFullYear()).padStart(4, "0")}-${part(date.getMonth() + 1)}-${part(date.getDate())}`;
}

export function toOptionalFormDate(date: Date | null): string | null {
  return date === null ? null : toFormDate(date);
}

/** Form dates are local calendar days. */
export function parseFormDate(value: string | undefined): Date | null {
  if (value === undefined || value === "") {
    return null;
  }
  return new Date(`${value}T00:00:00`);
}

function requireTarget(value: string | undefined, message: string): string {
  if (value === undefined || value === "") {
    throw new OperationError("invalid", message);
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
        boardTermId: requireTarget(target.boardTermId, message),
      };
    }
    case "section": {
      const message = "Rola w sekcji wymaga wskazania sekcji.";
      return { ...none, sectionId: requireTarget(target.sectionId, message) };
    }
    case "project": {
      const message = "Rola projektowa wymaga wskazania projektu.";
      return { ...none, projectId: requireTarget(target.projectId, message) };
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
 * the rest of the profile; `withoutSection` lists their role definitions.
 */
export async function resolveMemberRoleAssignments(
  executor: DatabaseExecutor,
  fields: readonly RoleAssignmentField[],
  withoutSection: ReadonlySet<string> = new Set(),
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
      withoutSection.has(definition.id);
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
