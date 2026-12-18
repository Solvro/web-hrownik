import type { Actor } from "@/lib/actor";
import { OperationError } from "@/lib/operation-error";
import { canManageProject } from "@/lib/permissions";

/** The board manages every project, a project's leaders only their own. */
export function assertCanManageProject(actor: Actor, projectId: string): void {
  if (!canManageProject(actor.permissions, projectId)) {
    throw new OperationError(
      "forbidden",
      "Brak uprawnień do zarządzania tym projektem.",
    );
  }
}
