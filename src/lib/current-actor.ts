import type { Actor } from "@/lib/actor";
import { loadActor } from "@/lib/actor";
import { getCurrentMember } from "@/lib/current-member";

/** The signed-in member, for server actions calling shared operations. */
export async function requireCurrentActor(): Promise<Actor> {
  const currentMember = await getCurrentMember();
  if (currentMember === null) {
    throw new Error("Unauthorized");
  }
  return loadActor(currentMember.id, "ui");
}
