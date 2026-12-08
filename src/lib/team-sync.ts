import { and, eq } from "drizzle-orm";

import { db } from "@/db";
import { externalAccount } from "@/db/schema/access";
import {
  addGuildMemberRole,
  removeGuildMemberRole,
} from "@/lib/integrations/discord";
import {
  addMemberToTeam,
  removeMemberFromTeam,
} from "@/lib/integrations/github";

interface SyncTarget {
  githubTeamSlug: string | null;
  discordRoleId: string | null;
}

interface SyncMember {
  id: string;
  githubUsername: string | null;
}

/** The member's linked Discord account; a free-text name is never an id. */
async function linkedDiscordId(memberId: string): Promise<string | null> {
  const account = await db.query.externalAccount.findFirst({
    where: and(
      eq(externalAccount.provider, "discord"),
      eq(externalAccount.memberId, memberId),
    ),
    columns: { externalId: true },
  });
  return account?.externalId ?? null;
}

/**
 * Team membership in the database is the source of truth; GitHub/Discord
 * sync is a best-effort side effect. A failure here (app not installed,
 * bot missing permissions, rate limit, ...) is logged, not thrown, so it
 * can't leave team_member out of sync with what the board just did.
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
  const discordId =
    target.discordRoleId === null ? null : await linkedDiscordId(member.id);
  if (target.discordRoleId !== null && discordId !== null) {
    try {
      await addGuildMemberRole(discordId, target.discordRoleId);
    } catch (error) {
      console.warn(
        `Failed to grant Discord role ${target.discordRoleId} to member ${member.id}:`,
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
  const discordId =
    target.discordRoleId === null ? null : await linkedDiscordId(member.id);
  if (target.discordRoleId !== null && discordId !== null) {
    try {
      await removeGuildMemberRole(discordId, target.discordRoleId);
    } catch (error) {
      console.warn(
        `Failed to revoke Discord role ${target.discordRoleId} from member ${member.id}:`,
        error,
      );
    }
  }
}
