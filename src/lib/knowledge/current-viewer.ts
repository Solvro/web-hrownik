import { cache } from "react";

import { loadActor } from "@/lib/actor";
import type { Actor } from "@/lib/actor";
import { getCurrentMember } from "@/lib/current-member";

/** Who reads knowledge pages; null for an account without a member profile. */
export const getKnowledgeViewer = cache(async (): Promise<Actor | null> => {
  const member = await getCurrentMember();
  return member === null ? null : loadActor(member.id, "ui");
});
