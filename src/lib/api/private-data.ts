import { asc, eq } from "drizzle-orm";

import { db } from "@/db";
import { member, memberEmail } from "@/db/schema/members";
import type { Actor } from "@/lib/actor";
import { can } from "@/lib/permissions";

import type { AuthenticatedApiKey } from "./authenticate";

/** Who is reading through a key. */
export interface Reader {
  key: AuthenticatedApiKey;
  actor: Actor;
}

/**
 * E-mails, HR notes and student data, for a write key whose owner manages
 * members, i.e. someone who may also edit them.
 */
export function canReadPrivateMemberData({ key, actor }: Reader): boolean {
  return key.access === "write" && can(actor.permissions, "members", "write");
}

export async function loadPrivateMemberData(memberId: string) {
  const row = await db.query.member.findFirst({
    columns: { studentIndex: true, discordHandleHint: true },
    where: eq(member.id, memberId),
    with: {
      emails: {
        columns: { email: true, kind: true },
        orderBy: asc(memberEmail.email),
      },
      hrNote: { columns: { content: true } },
    },
  });
  return {
    studentIndex: row?.studentIndex ?? null,
    discordHandleHint: row?.discordHandleHint ?? null,
    emails: row?.emails ?? [],
    hrNotes: row?.hrNote?.content ?? null,
  };
}
