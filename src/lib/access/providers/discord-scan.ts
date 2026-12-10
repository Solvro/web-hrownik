import type {
  DiscordBotMember,
  DiscordGuild,
  DiscordGuildMember,
} from "@/lib/integrations/discord";
import {
  DiscordApiError,
  DiscordRateLimitError,
  getBotMember,
  getDiscordGuild,
  getGuildMember,
  listGuildMembers,
} from "@/lib/integrations/discord";
import {
  computeMemberPermissions,
  hasManageRolesPermission,
  highestRole,
  isRoleManageableBy,
} from "@/lib/integrations/discord-permissions";

import type { MatchHint, TargetRef } from "../types";
import type {
  ScanResult,
  ScanScope,
  ScannedAccount,
  ScannedMembership,
  ScannedTarget,
} from "./types";

const AVATAR_SIZE = 64;

export const MEMBERS_INTENT_MESSAGE =
  "Bot nie może odczytać listy członków serwera. Włącz „Server Members Intent” w Discord Developer Portal (Bot → Privileged Gateway Intents).";

export function guildTarget(guildId: string): TargetRef {
  return { provider: "discord", kind: "discord_guild", id: guildId };
}

export function roleTarget(roleId: string): TargetRef {
  return { provider: "discord", kind: "discord_role", id: roleId };
}

/** What the bot may do in the guild, as far as roles go. */
export function describeBot(guild: DiscordGuild, bot: DiscordBotMember | null) {
  if (bot === null) {
    return { permissions: 0n, canManageRoles: false, highestRole: null };
  }
  const identity = { userId: bot.user.id, roleIds: bot.roles };
  const permissions = computeMemberPermissions(guild, guild.roles, identity);
  return {
    permissions,
    canManageRoles: hasManageRolesPermission(permissions),
    highestRole: highestRole(guild.roles, bot.roles, guild.id),
  };
}

/** Roles of the guild except @everyone, which can't be granted. */
export function assignableRoles(guild: DiscordGuild) {
  return guild.roles.filter((role) => role.id !== guild.id);
}

export function buildRoleTargets(
  guild: DiscordGuild,
  bot: DiscordBotMember | null,
): ScannedTarget[] {
  const { canManageRoles, highestRole: botRole } = describeBot(guild, bot);
  return assignableRoles(guild).map((role) => ({
    kind: "discord_role",
    externalId: role.id,
    label: role.name,
    parentExternalId: guild.id,
    metadata: {
      position: role.position,
      permissions: role.permissions,
      managed: role.managed,
    },
    manageable:
      canManageRoles &&
      botRole !== null &&
      isRoleManageableBy(botRole, role, guild.id),
  }));
}

export function buildGuildTarget(guild: DiscordGuild): ScannedTarget {
  return {
    kind: "discord_guild",
    externalId: guild.id,
    label: guild.name,
    parentExternalId: null,
    metadata: {},
    manageable: true,
  };
}

function matchHintsOf(member: DiscordGuildMember): MatchHint[] {
  const { user } = member;
  if (user.bot === true) {
    return [];
  }
  // A member whose stored hint is this snowflake is linked without asking;
  // a username only proposes the match to the board.
  const hints: MatchHint[] = [
    { field: "discordHandle", value: user.id, authoritative: true },
    { field: "discordHandle", value: user.username, authoritative: false },
  ];
  for (const name of new Set([user.global_name, member.nick])) {
    if (name !== null && name.trim() !== "") {
      hints.push({ field: "fullName", value: name, authoritative: false });
    }
  }
  return hints;
}

export function toScannedAccount(
  member: DiscordGuildMember,
  guild: DiscordGuild,
): ScannedAccount {
  const { user } = member;
  return {
    externalId: user.id,
    handle: user.username,
    displayName: member.nick ?? user.global_name ?? user.username,
    avatarUrl:
      user.avatar === null
        ? null
        : `https://cdn.discordapp.com/avatars/${user.id}/${user.avatar}.png?size=${AVATAR_SIZE}`,
    isBot: user.bot === true,
    isOwner: user.id === guild.owner_id,
    matchHints: matchHintsOf(member),
    metadata: {
      globalName: user.global_name,
      nick: member.nick,
      joinedAt: member.joined_at,
    },
  };
}

export function toScannedMemberships(
  member: DiscordGuildMember,
  guild: DiscordGuild,
): ScannedMembership[] {
  const membership = (target: TargetRef): ScannedMembership => ({
    accountExternalId: member.user.id,
    targetKind: target.kind,
    targetId: target.id,
    state: "member",
    level: null,
    externalRef: null,
    expiresAt: null,
    detail: null,
  });
  const knownRoles = new Set(assignableRoles(guild).map((role) => role.id));
  return [
    membership(guildTarget(guild.id)),
    ...member.roles
      .filter((roleId) => knownRoles.has(roleId))
      .map((roleId) => membership(roleTarget(roleId))),
  ];
}

/** Polish message for a failed read, shown as the scan's error. */
function scanError(error: unknown): Error {
  if (error instanceof DiscordRateLimitError) {
    return new Error(
      "Discord ograniczył liczbę zapytań. Spróbuj ponownie za chwilę.",
    );
  }
  if (error instanceof DiscordApiError) {
    if (error.status === 401) {
      return new Error("Token bota Discorda jest nieprawidłowy.");
    }
    if (error.status === 403 && error.path.includes("/members?")) {
      return new Error(MEMBERS_INTENT_MESSAGE);
    }
    if (error.status === 403 || error.status === 404) {
      return new Error(
        "Bot nie ma dostępu do serwera. Sprawdź, czy został na nim dodany i czy ID serwera jest poprawne.",
      );
    }
    if (error.status >= 500) {
      return new Error("Discord jest chwilowo niedostępny.");
    }
  }
  return error instanceof Error ? error : new Error(String(error));
}

async function scanFull(): Promise<ScanResult> {
  const [guild, bot, members] = await Promise.all([
    getDiscordGuild(),
    getBotMember(),
    listGuildMembers(),
  ]);
  const roles = buildRoleTargets(guild, bot);
  return {
    accounts: members.map((member) => toScannedAccount(member, guild)),
    memberships: members.flatMap((member) =>
      toScannedMemberships(member, guild),
    ),
    targets: [buildGuildTarget(guild), ...roles],
    stats: { members: members.length, roles: roles.length },
  };
}

async function scanAccounts(externalIds: string[]): Promise<ScanResult> {
  const guild = await getDiscordGuild();
  const accounts: ScannedAccount[] = [];
  const memberships: ScannedMembership[] = [];
  for (const externalId of externalIds) {
    // Someone who left is simply absent; the runner drops their rows.
    const member = await getGuildMember(externalId);
    if (member !== null) {
      accounts.push(toScannedAccount(member, guild));
      memberships.push(...toScannedMemberships(member, guild));
    }
  }
  return {
    accounts,
    memberships,
    targets: [],
    stats: { members: accounts.length },
  };
}

export async function scanDiscord(scope: ScanScope): Promise<ScanResult> {
  try {
    return scope.kind === "full"
      ? await scanFull()
      : await scanAccounts(scope.externalIds);
  } catch (error) {
    throw scanError(error);
  }
}
