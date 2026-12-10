export const DiscordPermission = {
  CREATE_INSTANT_INVITE: 1n << 0n,
  KICK_MEMBERS: 1n << 1n,
  BAN_MEMBERS: 1n << 2n,
  ADMINISTRATOR: 1n << 3n,
  MANAGE_CHANNELS: 1n << 4n,
  MANAGE_GUILD: 1n << 5n,
  VIEW_CHANNEL: 1n << 10n,
  MANAGE_ROLES: 1n << 28n,
} as const;

/** Any of these makes a role dangerous to hand out automatically. */
export const ELEVATED_ROLE_PERMISSIONS =
  DiscordPermission.ADMINISTRATOR |
  DiscordPermission.MANAGE_ROLES |
  DiscordPermission.MANAGE_CHANNELS |
  DiscordPermission.MANAGE_GUILD |
  DiscordPermission.KICK_MEMBERS |
  DiscordPermission.BAN_MEMBERS;

// Owners and administrators implicitly hold every permission.
const ALL_PERMISSIONS = (1n << 64n) - 1n;

/** Permission overwrite types as sent by Discord. */
export const OVERWRITE_TYPE_ROLE = 0;
export const OVERWRITE_TYPE_MEMBER = 1;

export interface DiscordPermissionOverwrite {
  id: string;
  type: number;
  /** Decimal bitfield strings. */
  allow: string;
  deny: string;
}

export interface MemberIdentity {
  userId: string;
  roleIds: readonly string[];
}

export interface RankedRole {
  id: string;
  position: number;
}

/**
 * Raw bit test on a role/overwrite bitfield. Deliberately ignores
 * ADMINISTRATOR; use `computeMemberPermissions` for effective permissions.
 */
export function hasPermission(bitfield: string, flag: bigint): boolean {
  return (BigInt(bitfield) & flag) === flag;
}

function has(permissions: bigint, flag: bigint): boolean {
  return (permissions & flag) === flag;
}

export function computeMemberPermissions(
  guild: { id: string; owner_id: string },
  roles: readonly { id: string; permissions: string }[],
  member: MemberIdentity,
): bigint {
  if (member.userId === guild.owner_id) {
    return ALL_PERMISSIONS;
  }

  // The @everyone role has the same id as the guild and applies to everyone.
  const applicable = new Set([guild.id, ...member.roleIds]);
  let permissions = 0n;
  for (const role of roles) {
    if (applicable.has(role.id)) {
      permissions |= BigInt(role.permissions);
    }
  }

  return has(permissions, DiscordPermission.ADMINISTRATOR)
    ? ALL_PERMISSIONS
    : permissions;
}

function applyOverwrite(
  permissions: bigint,
  allow: bigint,
  deny: bigint,
): bigint {
  return (permissions & ~deny) | allow;
}

/** Discord's channel overwrite algorithm applied on top of guild permissions. */
export function computeChannelPermissions(
  base: bigint,
  overwrites: readonly DiscordPermissionOverwrite[],
  member: MemberIdentity,
  guildId: string,
): bigint {
  if (has(base, DiscordPermission.ADMINISTRATOR)) {
    return ALL_PERMISSIONS;
  }

  let permissions = base;

  const everyone = overwrites.find((overwrite) => overwrite.id === guildId);
  if (everyone !== undefined) {
    permissions = applyOverwrite(
      permissions,
      BigInt(everyone.allow),
      BigInt(everyone.deny),
    );
  }

  let roleAllow = 0n;
  let roleDeny = 0n;
  for (const overwrite of overwrites) {
    if (
      overwrite.type === OVERWRITE_TYPE_ROLE &&
      member.roleIds.includes(overwrite.id)
    ) {
      roleAllow |= BigInt(overwrite.allow);
      roleDeny |= BigInt(overwrite.deny);
    }
  }
  permissions = applyOverwrite(permissions, roleAllow, roleDeny);

  const own = overwrites.find(
    (overwrite) =>
      overwrite.type === OVERWRITE_TYPE_MEMBER &&
      overwrite.id === member.userId,
  );
  if (own !== undefined) {
    permissions = applyOverwrite(
      permissions,
      BigInt(own.allow),
      BigInt(own.deny),
    );
  }

  return permissions;
}

export function roleHasElevatedPermissions(role: {
  permissions: string;
}): boolean {
  return (BigInt(role.permissions) & ELEVATED_ROLE_PERMISSIONS) !== 0n;
}

/**
 * Positive when `a` ranks above `b`, negative when below. Equal positions are
 * broken by creation order: the older role (lower snowflake) ranks higher.
 */
export function compareRolePositions(a: RankedRole, b: RankedRole): number {
  if (a.position !== b.position) {
    return a.position - b.position;
  }
  const idA = BigInt(a.id);
  const idB = BigInt(b.id);
  if (idA === idB) {
    return 0;
  }
  return idA < idB ? 1 : -1;
}

/** The member's top role, or @everyone when they hold none. */
export function highestRole(
  roles: readonly RankedRole[],
  memberRoleIds: readonly string[],
  guildId: string,
): RankedRole {
  let top: RankedRole | undefined;
  for (const role of roles) {
    if (
      memberRoleIds.includes(role.id) &&
      (top === undefined || compareRolePositions(role, top) > 0)
    ) {
      top = role;
    }
  }
  return (
    top ??
    roles.find((role) => role.id === guildId) ?? { id: guildId, position: 0 }
  );
}

/** Whether the bot has the permission needed to assign roles at all. */
export function hasManageRolesPermission(botPermissions: bigint): boolean {
  return has(botPermissions, DiscordPermission.MANAGE_ROLES);
}

/**
 * Role hierarchy check only: the bot can assign a role that sits strictly
 * below its highest role and is neither managed nor @everyone. Pair it with
 * `hasManageRolesPermission`.
 */
export function isRoleManageableBy(
  botHighestRole: RankedRole,
  role: RankedRole & { managed: boolean },
  guildId: string,
): boolean {
  return (
    role.id !== guildId &&
    !role.managed &&
    compareRolePositions(botHighestRole, role) > 0
  );
}

export function canKickMember(options: {
  botPermissions: bigint;
  botHighestRole: RankedRole;
  target: MemberIdentity;
  guild: { id: string; owner_id: string };
  roles: readonly RankedRole[];
}): boolean {
  const { botPermissions, botHighestRole, target, guild, roles } = options;
  return (
    has(botPermissions, DiscordPermission.KICK_MEMBERS) &&
    target.userId !== guild.owner_id &&
    compareRolePositions(
      botHighestRole,
      highestRole(roles, target.roleIds, guild.id),
    ) > 0
  );
}
