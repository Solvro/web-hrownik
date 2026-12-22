import { createHash } from "node:crypto";

import { toOptionalFormDate } from "@/lib/form-dates";

/**
 * A fingerprint of role rows as a form showed them. A form lists all of a
 * member's (or project's) roles and saving replaces them, so a save from a
 * form opened before someone else changed those roles (e.g. through the API)
 * would undo that change; comparing versions refuses it instead.
 */
export function roleRowsVersion(
  rows: readonly { id: string; startedAt: Date; endedAt: Date | null }[],
): string {
  const canonical = rows
    .map((row) =>
      [
        row.id,
        toOptionalFormDate(row.startedAt),
        toOptionalFormDate(row.endedAt),
      ].join("|"),
    )
    .toSorted();
  return createHash("sha256").update(canonical.join("\n")).digest("hex");
}

/** Roles the member form shows; project roles live with the project. */
export function isMemberFormRole(row: {
  roleDefinition: { scope: string };
}): boolean {
  return (
    row.roleDefinition.scope !== "project" &&
    row.roleDefinition.scope !== "project_team"
  );
}

export const STALE_ROLES_MESSAGE =
  "Role zmieniły się od otwarcia formularza. Odśwież stronę, żeby nie cofnąć tych zmian.";

export const STALE_FORM_MESSAGE =
  "Dane zmieniły się od otwarcia formularza. Odśwież stronę, żeby nie cofnąć tych zmian.";
