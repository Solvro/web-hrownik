import { eq } from "drizzle-orm";

import type { DatabaseExecutor } from "@/db";
import { member, memberEmail } from "@/db/schema/members";
import { foldCaseAndDiacritics } from "@/lib/text-matching";

import type { MatchCandidate, MatchHint } from "./types";

export interface MatchableMember {
  id: string;
  fullName: string;
  githubUsername: string | null;
  /** The raw Discord name or id kept as a matching hint. */
  discordHandle?: string | null;
  emails: string[];
}

function normalize(field: MatchHint["field"], value: string): string {
  const trimmed = value.trim();
  switch (field) {
    case "fullName": {
      return foldCaseAndDiacritics(trimmed).replaceAll(/\s+/gu, " ");
    }
    case "discordHandle": {
      return trimmed.replace(/^@/u, "").toLowerCase();
    }
    case "githubUsername":
    case "email": {
      return trimmed.toLowerCase();
    }
  }
}

function memberValues(
  field: MatchHint["field"],
  candidate: MatchableMember,
): string[] {
  switch (field) {
    case "githubUsername": {
      return candidate.githubUsername === null
        ? []
        : [candidate.githubUsername];
    }
    case "discordHandle": {
      return candidate.discordHandle == null ? [] : [candidate.discordHandle];
    }
    case "email": {
      return candidate.emails;
    }
    case "fullName": {
      return [candidate.fullName];
    }
  }
}

function matchesHint(hint: MatchHint, candidate: MatchableMember): boolean {
  const value = normalize(hint.field, hint.value);
  return (
    value !== "" &&
    memberValues(hint.field, candidate).some(
      (memberValue) => normalize(hint.field, memberValue) === value,
    )
  );
}

/** Members an unlinked account probably belongs to, for „Powiąż z X?". */
export function findMatchCandidates(
  hints: readonly MatchHint[],
  members: readonly MatchableMember[],
): MatchCandidate[] {
  const candidates: MatchCandidate[] = [];
  for (const hint of hints) {
    for (const candidate of members) {
      if (
        matchesHint(hint, candidate) &&
        !candidates.some(({ memberId }) => memberId === candidate.id)
      ) {
        candidates.push({
          memberId: candidate.id,
          fullName: candidate.fullName,
          field: hint.field,
        });
      }
    }
  }
  return candidates;
}

/**
 * The member to link without asking, when an authoritative hint matches
 * exactly one member. Ambiguity (e.g. two members with one login) is left
 * for the board to resolve.
 */
export function findAuthoritativeMatch(
  hints: readonly MatchHint[],
  members: readonly MatchableMember[],
): string | null {
  const matches = new Set<string>();
  for (const hint of hints) {
    if (!hint.authoritative) {
      continue;
    }
    for (const candidate of members) {
      if (matchesHint(hint, candidate)) {
        matches.add(candidate.id);
      }
    }
  }
  const [memberId] = matches;
  return matches.size === 1 ? memberId : null;
}

export async function loadMatchableMembers(
  executor: DatabaseExecutor,
): Promise<MatchableMember[]> {
  const rows = await executor
    .select({
      id: member.id,
      fullName: member.fullName,
      githubUsername: member.githubUsername,
      discordHandle: member.discordHandleHint,
      email: memberEmail.email,
    })
    .from(member)
    .leftJoin(memberEmail, eq(memberEmail.memberId, member.id));

  const byId = new Map<string, MatchableMember>();
  for (const row of rows) {
    const existing = byId.get(row.id) ?? {
      id: row.id,
      fullName: row.fullName,
      githubUsername: row.githubUsername,
      discordHandle: row.discordHandle,
      emails: [],
    };
    if (row.email !== null) {
      existing.emails.push(row.email);
    }
    byId.set(row.id, existing);
  }
  return [...byId.values()];
}
