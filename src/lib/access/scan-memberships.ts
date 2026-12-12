import type { ScannedMembership } from "./providers/types";
import type { MembershipState } from "./types";

const STATE_PRIORITY: Record<MembershipState, number> = {
  member: 3,
  invited: 2,
  invite_failed: 1,
  collaborator: 0,
};

/**
 * API pages and overlapping lookups can report the same membership twice.
 * Match the database's unique key before a bulk upsert. Active membership
 * beats invitation records; the later observation wins for equal states.
 */
export function deduplicateScanMemberships(
  memberships: readonly ScannedMembership[],
): ScannedMembership[] {
  const unique = new Map<string, ScannedMembership>();
  for (const membership of memberships) {
    const key = JSON.stringify([
      membership.accountExternalId,
      membership.targetKind,
      membership.targetId,
    ]);
    const previous = unique.get(key);
    if (
      previous === undefined ||
      STATE_PRIORITY[membership.state] >= STATE_PRIORITY[previous.state]
    ) {
      unique.set(key, membership);
    }
  }
  return [...unique.values()];
}
