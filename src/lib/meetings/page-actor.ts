import { cache } from "react";

import type { Actor } from "@/lib/actor";
import { loadActor } from "@/lib/actor";
import { getCurrentMember } from "@/lib/current-member";

/** The signed-in member as an actor and whether they may use meetings. */
export const getMeetingsPageAccess = cache(
  async (): Promise<{
    actor: Actor | null;
    canRead: boolean;
    canWrite: boolean;
  }> => {
    const member = await getCurrentMember();
    if (member === null) {
      return { actor: null, canRead: false, canWrite: false };
    }
    const actor = await loadActor(member.id, "ui");
    return {
      actor,
      canRead: actor.permissions.grants.has("meetings:read"),
      canWrite: actor.permissions.grants.has("meetings:write"),
    };
  },
);
