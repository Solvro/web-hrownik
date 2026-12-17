import type { MemberPermissions } from "@/lib/permissions";
import { getMemberPermissions } from "@/lib/permissions";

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
