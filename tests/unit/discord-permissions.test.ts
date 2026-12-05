import { describe, expect, it } from "vitest";

import {
  DiscordPermission,
  OVERWRITE_TYPE_MEMBER,
  OVERWRITE_TYPE_ROLE,
  canKickMember,
  compareRolePositions,
  computeChannelPermissions,
  computeMemberPermissions,
  hasManageRolesPermission,
  hasPermission,
  highestRole,
  isRoleManageableBy,
  roleHasElevatedPermissions,
} from "@/lib/integrations/discord-permissions";

const GUILD_ID = "100000000000000000";
const OWNER_ID = "900000000000000000";
const guild = { id: GUILD_ID, owner_id: OWNER_ID };
const BEYOND_INT32 = 1n << 40n;

function member(userId: string, ...roleIds: string[]) {
  return { userId, roleIds };
}

describe("hasPermission", () => {
  it("handles bits beyond 2^31", () => {
    const bitfield = String(DiscordPermission.MANAGE_ROLES | BEYOND_INT32);
    expect(hasPermission(bitfield, DiscordPermission.MANAGE_ROLES)).toBe(true);
    expect(hasPermission(bitfield, DiscordPermission.KICK_MEMBERS)).toBe(false);
  });

  it("ignores ADMINISTRATOR implications", () => {
    const bitfield = String(DiscordPermission.ADMINISTRATOR);
    expect(hasPermission(bitfield, DiscordPermission.KICK_MEMBERS)).toBe(false);
  });
});

describe("computeMemberPermissions", () => {
  const roles = [
    { id: GUILD_ID, permissions: String(DiscordPermission.VIEW_CHANNEL) },
    {
      id: "200000000000000000",
      permissions: String(DiscordPermission.KICK_MEMBERS),
    },
    {
      id: "300000000000000000",
      permissions: String(DiscordPermission.ADMINISTRATOR),
    },
  ];

  it("combines @everyone with the member's roles", () => {
    const permissions = computeMemberPermissions(
      guild,
      roles,
      member("1", "200000000000000000"),
    );
    expect(permissions).toBe(
      DiscordPermission.VIEW_CHANNEL | DiscordPermission.KICK_MEMBERS,
    );
  });

  it("grants everything to administrators", () => {
    const permissions = computeMemberPermissions(
      guild,
      roles,
      member("1", "300000000000000000"),
    );
    expect(permissions & DiscordPermission.BAN_MEMBERS).not.toBe(0n);
    expect(permissions & BEYOND_INT32).not.toBe(0n);
  });

  it("grants everything to the owner", () => {
    const permissions = computeMemberPermissions(guild, [], member(OWNER_ID));
    expect(permissions & DiscordPermission.MANAGE_GUILD).not.toBe(0n);
  });
});

describe("computeChannelPermissions", () => {
  const base = DiscordPermission.VIEW_CHANNEL;
  const roleA = "210000000000000000";
  const roleB = "220000000000000000";
  const userId = "5";

  it("short-circuits for administrators", () => {
    const permissions = computeChannelPermissions(
      DiscordPermission.ADMINISTRATOR,
      [
        {
          id: GUILD_ID,
          type: OVERWRITE_TYPE_ROLE,
          allow: "0",
          deny: String(DiscordPermission.VIEW_CHANNEL),
        },
      ],
      member(userId),
      GUILD_ID,
    );
    expect(permissions & DiscordPermission.VIEW_CHANNEL).not.toBe(0n);
  });

  it("applies @everyone, then roles, then the member overwrite", () => {
    const overwrites = [
      {
        id: GUILD_ID,
        type: OVERWRITE_TYPE_ROLE,
        allow: "0",
        deny: String(DiscordPermission.VIEW_CHANNEL),
      },
      {
        id: roleA,
        type: OVERWRITE_TYPE_ROLE,
        allow: String(DiscordPermission.VIEW_CHANNEL),
        deny: "0",
      },
      {
        id: roleB,
        type: OVERWRITE_TYPE_ROLE,
        allow: "0",
        deny: String(DiscordPermission.CREATE_INSTANT_INVITE),
      },
      {
        id: userId,
        type: OVERWRITE_TYPE_MEMBER,
        allow: String(DiscordPermission.CREATE_INSTANT_INVITE),
        deny: "0",
      },
    ];

    // @everyone denies view, roleA gives it back.
    const viaRole = computeChannelPermissions(
      base,
      overwrites,
      member("6", roleA),
      GUILD_ID,
    );
    expect(viaRole).toBe(DiscordPermission.VIEW_CHANNEL);

    // roleB denies invites; the member overwrite wins over the role deny.
    const withInvite = computeChannelPermissions(
      base | DiscordPermission.CREATE_INSTANT_INVITE,
      overwrites,
      member(userId, roleA, roleB),
      GUILD_ID,
    );
    expect(withInvite).toBe(
      DiscordPermission.VIEW_CHANNEL | DiscordPermission.CREATE_INSTANT_INVITE,
    );

    // Without roles @everyone's deny stays in force.
    const denied = computeChannelPermissions(
      base,
      overwrites,
      member("7"),
      GUILD_ID,
    );
    expect(denied).toBe(0n);
  });

  it("lets a role allow beat a role deny", () => {
    const permissions = computeChannelPermissions(
      0n,
      [
        {
          id: roleA,
          type: OVERWRITE_TYPE_ROLE,
          allow: String(DiscordPermission.VIEW_CHANNEL),
          deny: "0",
        },
        {
          id: roleB,
          type: OVERWRITE_TYPE_ROLE,
          allow: "0",
          deny: String(DiscordPermission.VIEW_CHANNEL),
        },
      ],
      member(userId, roleA, roleB),
      GUILD_ID,
    );
    expect(permissions).toBe(DiscordPermission.VIEW_CHANNEL);
  });
});

describe("roleHasElevatedPermissions", () => {
  it("flags dangerous roles only", () => {
    expect(
      roleHasElevatedPermissions({
        permissions: String(DiscordPermission.BAN_MEMBERS),
      }),
    ).toBe(true);
    expect(
      roleHasElevatedPermissions({
        permissions: String(
          DiscordPermission.VIEW_CHANNEL |
            DiscordPermission.CREATE_INSTANT_INVITE,
        ),
      }),
    ).toBe(false);
  });
});

describe("role hierarchy", () => {
  const low = { id: "200000000000000000", position: 2 };
  const high = { id: "300000000000000000", position: 5 };

  it("orders by position and breaks ties by lower id", () => {
    expect(compareRolePositions(high, low)).toBeGreaterThan(0);
    expect(compareRolePositions(low, high)).toBeLessThan(0);

    const older = { id: "400000000000000000", position: 3 };
    const newer = { id: "400000000000000001", position: 3 };
    expect(compareRolePositions(older, newer)).toBeGreaterThan(0);
    expect(compareRolePositions(newer, older)).toBeLessThan(0);
    expect(compareRolePositions(older, older)).toBe(0);
  });

  it("compares ids beyond Number precision", () => {
    const older = { id: "9007199254740993", position: 1 };
    const newer = { id: "9007199254740995", position: 1 };
    expect(compareRolePositions(older, newer)).toBeGreaterThan(0);
  });

  it("finds the highest role and falls back to @everyone", () => {
    const everyone = { id: GUILD_ID, position: 0 };
    const roles = [everyone, low, high];
    expect(highestRole(roles, [low.id, high.id], GUILD_ID)).toBe(high);
    expect(highestRole(roles, [], GUILD_ID)).toBe(everyone);
  });

  it("requires a strictly lower, unmanaged, non-@everyone role", () => {
    const role = { ...low, managed: false };
    expect(isRoleManageableBy(high, role, GUILD_ID)).toBe(true);
    expect(isRoleManageableBy(low, role, GUILD_ID)).toBe(false);
    expect(isRoleManageableBy(high, { ...role, managed: true }, GUILD_ID)).toBe(
      false,
    );
    expect(
      isRoleManageableBy(
        high,
        { id: GUILD_ID, position: 0, managed: false },
        GUILD_ID,
      ),
    ).toBe(false);
  });

  it("checks MANAGE_ROLES separately", () => {
    expect(hasManageRolesPermission(DiscordPermission.MANAGE_ROLES)).toBe(true);
    expect(hasManageRolesPermission(DiscordPermission.KICK_MEMBERS)).toBe(
      false,
    );
  });

  it("decides whether a member can be kicked", () => {
    const roles = [{ id: GUILD_ID, position: 0 }, low, high];
    const options = {
      botPermissions: DiscordPermission.KICK_MEMBERS,
      botHighestRole: high,
      guild,
      roles,
    };

    expect(canKickMember({ ...options, target: member("1", low.id) })).toBe(
      true,
    );
    expect(canKickMember({ ...options, target: member("1", high.id) })).toBe(
      false,
    );
    expect(canKickMember({ ...options, target: member(OWNER_ID) })).toBe(false);
    expect(
      canKickMember({
        ...options,
        botPermissions: 0n,
        target: member("1", low.id),
      }),
    ).toBe(false);
  });
});
