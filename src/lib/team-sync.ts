import {
  addMemberToTeam,
  removeMemberFromTeam,
} from "@/lib/integrations/github";

interface SyncTarget {
  githubTeamSlug: string | null;
}

interface SyncMember {
  githubUsername: string | null;
}

/**
 * Team membership in the database is the source of truth; GitHub sync is a
 * best-effort side effect. A failure here (app not installed, rate limit,
 * ...) is logged, not thrown, so it can't leave team_member out of sync
 * with what the board just did. Discord roles are not handled here: they
 * follow the confirmed access diff.
 */
export async function grantTeamAccess(
  target: SyncTarget,
  member: SyncMember,
): Promise<void> {
  if (target.githubTeamSlug !== null && member.githubUsername !== null) {
    try {
      await addMemberToTeam(target.githubTeamSlug, member.githubUsername);
    } catch (error) {
      console.warn(
        `Failed to add ${member.githubUsername} to GitHub team ${target.githubTeamSlug}:`,
        error,
      );
    }
  }
}

export async function revokeTeamAccess(
  target: SyncTarget,
  member: SyncMember,
): Promise<void> {
  if (target.githubTeamSlug !== null && member.githubUsername !== null) {
    try {
      await removeMemberFromTeam(target.githubTeamSlug, member.githubUsername);
    } catch (error) {
      console.warn(
        `Failed to remove ${member.githubUsername} from GitHub team ${target.githubTeamSlug}:`,
        error,
      );
    }
  }
}
