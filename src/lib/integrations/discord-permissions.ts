const bit = (position: number): bigint => 1n << BigInt(position);
const NONE = 0n;

export const DiscordPermission = {
  CREATE_INSTANT_INVITE: bit(0),
  KICK_MEMBERS: bit(1),
  BAN_MEMBERS: bit(2),
  ADMINISTRATOR: bit(3),
  MANAGE_CHANNELS: bit(4),
  MANAGE_GUILD: bit(5),
  VIEW_CHANNEL: bit(10),
  MANAGE_ROLES: bit(28),
} as const;

/** Permissions that make a role dangerous to hand out automatically. */
export const ELEVATED_ROLE_PERMISSIONS: readonly bigint[] = [
  DiscordPermission.ADMINISTRATOR,
  DiscordPermission.MANAGE_ROLES,
  DiscordPermission.MANAGE_CHANNELS,
  DiscordPermission.MANAGE_GUILD,
  DiscordPermission.KICK_MEMBERS,
  DiscordPermission.BAN_MEMBERS,
];

// Owners and administrators implicitly hold every permission.
const ALL_PERMISSIONS = bit(64) - 1n;

interface PermissionRole {
  id: string;
  permissions: string;
}

export function hasPermission(bitfield: string, flag: bigint): boolean {
  return (BigInt(bitfield) & flag) === flag;
}

export function computeMemberPermissions(
  guild: { id: string; owner_id: string },
  roles: readonly PermissionRole[],
  memberRoleIds: readonly string[],
  memberUserId?: string,
): bigint {
  if (memberUserId !== undefined && memberUserId === guild.owner_id) {
    return ALL_PERMISSIONS;
  }

  // The @everyone role has the same id as the guild and applies to everyone.
  const applicable = new Set([guild.id, ...memberRoleIds]);
  let permissions = NONE;
  for (const role of roles) {
    if (applicable.has(role.id)) {
      permissions |= BigInt(role.permissions);
    }
  }

  return (permissions & DiscordPermission.ADMINISTRATOR) === NONE
    ? permissions
    : ALL_PERMISSIONS;
}

export function roleHasElevatedPermissions(role: {
  permissions: string;
}): boolean {
  const bitfield = BigInt(role.permissions);
  return ELEVATED_ROLE_PERMISSIONS.some((flag) => (bitfield & flag) === flag);
}

/** The bot can only manage roles strictly below its highest role. */
export function canBotManageRole(
  botHighestPosition: number,
  role: { id: string; position: number; managed: boolean },
  guildId: string,
): boolean {
  return (
    role.id !== guildId && !role.managed && role.position < botHighestPosition
  );
}
