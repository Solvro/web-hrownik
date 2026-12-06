/* eslint-disable @typescript-eslint/require-await -- in-memory implementations of async client functions */
import type * as DiscordClient from "@/lib/integrations/discord";
import type { DiscordPermissionOverwrite } from "@/lib/integrations/discord-permissions";
import { DiscordPermission } from "@/lib/integrations/discord-permissions";

type Client = typeof DiscordClient;

export function snowflake(n: number): string {
  return String(100_000_000_000_000_000n + BigInt(n));
}

export const GUILD_ID = snowflake(1);
export const OWNER_ID = snowflake(2);
export const BOT_ID = snowflake(3);
export const BOT_ROLE_ID = snowflake(4);
export const INVITE_CHANNEL_ID = snowflake(5);

export interface FakeRole {
  id: string;
  name: string;
  position: number;
  permissions: bigint;
  managed?: boolean;
}

export interface FakeMember {
  id: string;
  username: string;
  globalName: string | null;
  nick: string | null;
  bot: boolean;
  roleIds: string[];
}

type ClientFunction =
  | "getDiscordGuild"
  | "getCurrentApplication"
  | "getChannel"
  | "listGuildMembers"
  | "getGuildMember"
  | "getBotMember"
  | "createGuildInvite"
  | "addGuildMemberRole"
  | "removeGuildMemberRole"
  | "removeGuildMember";

interface FakeGuildState {
  name: string;
  roles: FakeRole[];
  members: Map<string, FakeMember>;
  applicationFlags: number;
  inviteChannelConfigured: boolean;
  channelOverwrites: DiscordPermissionOverwrite[];
  /** The guild the invite channel belongs to. */
  channelGuildId: string;
  /** Errors thrown (once each, in order) by the named client function. */
  failures: Map<string, Error[]>;
  /** Every mutating call: "add_role user role", "kick user", "invite". */
  calls: string[];
  inviteCounter: number;
}

export const DEFAULT_BOT_PERMISSIONS =
  DiscordPermission.CREATE_INSTANT_INVITE |
  DiscordPermission.VIEW_CHANNEL |
  DiscordPermission.KICK_MEMBERS |
  DiscordPermission.MANAGE_ROLES;

export const fakeGuild: FakeGuildState = {
  name: "Solvro",
  roles: [],
  members: new Map(),
  applicationFlags: 0,
  inviteChannelConfigured: true,
  channelOverwrites: [],
  channelGuildId: GUILD_ID,
  failures: new Map(),
  calls: [],
  inviteCounter: 0,
};

/** A guild with @everyone and a bot above whatever roles tests add. */
export function resetFakeGuild(): void {
  fakeGuild.name = "Solvro";
  fakeGuild.roles = [
    { id: GUILD_ID, name: "@everyone", position: 0, permissions: 0n },
    {
      id: BOT_ROLE_ID,
      name: "HRownik",
      position: 100,
      permissions: DEFAULT_BOT_PERMISSIONS,
      managed: true,
    },
  ];
  fakeGuild.members = new Map();
  fakeGuild.applicationFlags = 1 << 14;
  fakeGuild.inviteChannelConfigured = true;
  fakeGuild.channelOverwrites = [];
  fakeGuild.channelGuildId = GUILD_ID;
  fakeGuild.failures = new Map();
  fakeGuild.calls = [];
  fakeGuild.inviteCounter = 0;
  addMember(OWNER_ID, "owner");
  addMember(BOT_ID, "hrownik", { bot: true, roleIds: [BOT_ROLE_ID] });
}

export function addRole(
  id: string,
  name: string,
  overrides: Partial<Omit<FakeRole, "id" | "name">> = {},
): FakeRole {
  const role: FakeRole = {
    id,
    name,
    position: 10,
    permissions: 0n,
    ...overrides,
  };
  fakeGuild.roles.push(role);
  return role;
}

export function updateRole(
  id: string,
  changes: Partial<Omit<FakeRole, "id">>,
): void {
  const found = fakeGuild.roles.find((role) => role.id === id);
  if (found === undefined) {
    throw new Error(`Unknown fake role ${id}`);
  }
  Object.assign(found, changes);
}

/** Deletes a role from the guild and from everyone holding it. */
export function deleteRole(id: string): void {
  fakeGuild.roles = fakeGuild.roles.filter((role) => role.id !== id);
  for (const holder of fakeGuild.members.values()) {
    holder.roleIds = holder.roleIds.filter((roleId) => roleId !== id);
  }
}

export function setRoles(userId: string, roleIds: string[]): void {
  const found = fakeGuild.members.get(userId);
  if (found === undefined) {
    throw new Error(`Unknown fake member ${userId}`);
  }
  found.roleIds = roleIds;
}

export function addMember(
  id: string,
  username: string,
  overrides: Partial<Omit<FakeMember, "id" | "username">> = {},
): FakeMember {
  const created: FakeMember = {
    id,
    username,
    globalName: null,
    nick: null,
    bot: false,
    roleIds: [],
    ...overrides,
  };
  fakeGuild.members.set(id, created);
  return created;
}

export function failNext(name: ClientFunction, ...errors: Error[]): void {
  fakeGuild.failures.set(name, [
    ...(fakeGuild.failures.get(name) ?? []),
    ...errors,
  ]);
}

export function rolesOf(userId: string): string[] {
  return fakeGuild.members.get(userId)?.roleIds ?? [];
}

function maybeFail(name: ClientFunction): void {
  const next = fakeGuild.failures.get(name)?.shift();
  if (next !== undefined) {
    throw next;
  }
}

function toGuildMember(member: FakeMember): DiscordClient.DiscordGuildMember {
  return {
    user: {
      id: member.id,
      username: member.username,
      global_name: member.globalName,
      avatar: null,
      ...(member.bot ? { bot: true } : {}),
    },
    nick: member.nick,
    roles: member.roleIds,
    joined_at: "2025-01-01T00:00:00.000Z",
  };
}

function guildResponse(): Awaited<ReturnType<Client["getDiscordGuild"]>> {
  return {
    id: GUILD_ID,
    name: fakeGuild.name,
    owner_id: OWNER_ID,
    roles: fakeGuild.roles.map((role) => ({
      id: role.id,
      name: role.name,
      position: role.position,
      permissions: String(role.permissions),
      managed: role.managed ?? false,
      color: 0,
    })),
  };
}

function unknownMember(original: Client): Error {
  return new original.DiscordApiError(
    404,
    original.DiscordErrorCode.UNKNOWN_MEMBER,
    "/members",
    "Unknown Member",
  );
}

/**
 * Replacement for `@/lib/integrations/discord` backed by `fakeGuild`, for
 * `vi.mock`. The error classes and pure helpers stay real.
 */
export function createDiscordMock(original: Client): Client {
  const mock: Partial<Client> = {
    isDiscordConfigured: () => true,
    getDiscordGuildId: () => GUILD_ID,
    getDiscordInviteChannelId: () =>
      fakeGuild.inviteChannelConfigured ? INVITE_CHANNEL_ID : null,
    getDiscordGuild: async () => {
      maybeFail("getDiscordGuild");
      return guildResponse();
    },
    listGuildRoles: async () => guildResponse().roles,
    getCurrentApplication: async () => {
      maybeFail("getCurrentApplication");
      return { id: snowflake(9), flags: fakeGuild.applicationFlags };
    },
    getChannel: async (channelId) => {
      maybeFail("getChannel");
      return {
        id: channelId,
        guild_id: fakeGuild.channelGuildId,
        permission_overwrites: fakeGuild.channelOverwrites,
      };
    },
    listGuildMembers: async () => {
      maybeFail("listGuildMembers");
      return [...fakeGuild.members.values()].map((member) =>
        toGuildMember(member),
      );
    },
    getGuildMember: async (userId) => {
      maybeFail("getGuildMember");
      const found = fakeGuild.members.get(userId);
      return found === undefined ? null : toGuildMember(found);
    },
    getBotMember: async () => {
      maybeFail("getBotMember");
      const bot = fakeGuild.members.get(BOT_ID);
      return bot === undefined
        ? null
        : { user: toGuildMember(bot).user, roles: bot.roleIds };
    },
    createGuildInvite: async () => {
      maybeFail("createGuildInvite");
      fakeGuild.inviteCounter += 1;
      fakeGuild.calls.push("invite");
      return {
        code: `kod${fakeGuild.inviteCounter}`,
        url: `https://discord.gg/kod${fakeGuild.inviteCounter}`,
        expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      };
    },
    addGuildMemberRole: async (userId, roleId) => {
      maybeFail("addGuildMemberRole");
      const found = fakeGuild.members.get(userId);
      if (found === undefined) {
        throw unknownMember(original);
      }
      fakeGuild.calls.push(`add_role ${userId} ${roleId}`);
      if (!found.roleIds.includes(roleId)) {
        found.roleIds.push(roleId);
      }
    },
    removeGuildMemberRole: async (userId, roleId) => {
      maybeFail("removeGuildMemberRole");
      const found = fakeGuild.members.get(userId);
      if (found === undefined) {
        throw unknownMember(original);
      }
      fakeGuild.calls.push(`remove_role ${userId} ${roleId}`);
      found.roleIds = found.roleIds.filter((id) => id !== roleId);
    },
    removeGuildMember: async (userId) => {
      maybeFail("removeGuildMember");
      if (!fakeGuild.members.has(userId)) {
        throw unknownMember(original);
      }
      fakeGuild.calls.push(`kick ${userId}`);
      fakeGuild.members.delete(userId);
    },
  };
  return { ...original, ...mock };
}
