import { describe, expect, it } from "vitest";

import {
  DiscordPermission,
  canBotManageRole,
  computeMemberPermissions,
  hasPermission,
  roleHasElevatedPermissions,
} from "@/lib/integrations/discord-permissions";

const bit = (position: number): bigint => 1n << BigInt(position);
const guild = { id: "100", owner_id: "owner" };

describe("hasPermission", () => {
  it("handles bits beyond 2^31", () => {
    const bitfield = String(DiscordPermission.MANAGE_ROLES | bit(40));
    expect(hasPermission(bitfield, DiscordPermission.MANAGE_ROLES)).toBe(true);
    expect(hasPermission(bitfield, DiscordPermission.KICK_MEMBERS)).toBe(false);
  });
});

describe("computeMemberPermissions", () => {
  const roles = [
    { id: "100", permissions: String(DiscordPermission.VIEW_CHANNEL) },
    { id: "200", permissions: String(DiscordPermission.KICK_MEMBERS) },
    { id: "300", permissions: String(DiscordPermission.ADMINISTRATOR) },
  ];

  it("combines @everyone with the member's roles", () => {
    const permissions = computeMemberPermissions(guild, roles, ["200"]);
    expect(permissions).toBe(
      DiscordPermission.VIEW_CHANNEL | DiscordPermission.KICK_MEMBERS,
    );
  });

  it("grants everything to administrators", () => {
    const permissions = computeMemberPermissions(guild, roles, ["300"]);
    expect(permissions & DiscordPermission.BAN_MEMBERS).not.toBe(0n);
    expect(permissions & bit(40)).not.toBe(0n);
  });

  it("grants everything to the owner", () => {
    const permissions = computeMemberPermissions(guild, [], [], "owner");
    expect(permissions & DiscordPermission.MANAGE_GUILD).not.toBe(0n);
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

describe("canBotManageRole", () => {
  const role = { id: "200", position: 3, managed: false };

  it("requires a strictly lower position", () => {
    expect(canBotManageRole(4, role, "100")).toBe(true);
    expect(canBotManageRole(3, role, "100")).toBe(false);
  });

  it("rejects managed roles and @everyone", () => {
    expect(canBotManageRole(10, { ...role, managed: true }, "100")).toBe(false);
    expect(
      canBotManageRole(10, { ...role, id: "100", position: 0 }, "100"),
    ).toBe(false);
  });
});
