import { OperationError } from "@/lib/operation-error";
import type { MemberPermissions } from "@/lib/permissions";
import { can, getMemberPermissions } from "@/lib/permissions";
import type { PermissionResourceKey } from "@/lib/permissions/catalog";

export type ActorSource = "ui" | "api" | "mcp";

/** The member an operation runs as, whether they clicked it or their key did. */
export interface Actor {
  permissions: MemberPermissions;
  source: ActorSource;
}

/** Permissions are read now, so a revoked role limits the next operation. */
export async function loadActor(
  memberId: string,
  source: ActorSource,
): Promise<Actor> {
  return { permissions: await getMemberPermissions(memberId), source };
}

/** Throws the given refusal unless the actor holds the grant. */
export function assertActorCan(
  actor: Actor,
  resource: PermissionResourceKey,
  action: string,
  deniedMessage: string,
): void {
  if (!can(actor.permissions, resource, action)) {
    throw new OperationError("forbidden", deniedMessage);
  }
}
