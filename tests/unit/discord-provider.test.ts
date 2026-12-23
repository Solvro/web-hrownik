import { beforeEach, describe, expect, it, vi } from "vitest";

import { builtInProviders } from "@/lib/access/providers";
import { discordProvider } from "@/lib/access/providers/discord";
import { getAccessProvider } from "@/lib/access/providers/registry";
import type {
  ExecutableOperation,
  OperationResult,
} from "@/lib/access/providers/types";
import type { TargetState } from "@/lib/access/types";
import {
  DiscordApiError,
  DiscordErrorCode,
  DiscordInvalidIdError,
  DiscordNetworkError,
  DiscordRateLimitError,
} from "@/lib/integrations/discord";
import {
  DiscordPermission,
  OVERWRITE_TYPE_ROLE,
} from "@/lib/integrations/discord-permissions";

import {
  BOT_ID,
  BOT_ROLE_ID,
  DEFAULT_BOT_PERMISSIONS,
  GUILD_ID,
  INVITE_CHANNEL_ID,
  OWNER_ID,
  addMember,
  addRole,
  failNext,
  fakeGuild,
  resetFakeGuild,
  rolesOf,
  snowflake,
  updateRole,
} from "../fixtures/fake-discord-guild";

vi.mock("@/lib/integrations/discord", async (importOriginal) => {
  const { createDiscordMock } = await import("../fixtures/fake-discord-guild");
  return createDiscordMock(
    await importOriginal<typeof import("@/lib/integrations/discord")>(),
  );
});

const JAN = snowflake(100);
const ANNA = snowflake(101);
const FRONTEND = snowflake(200);
const BACKEND = snowflake(201);
const ADMIN_ROLE = snowflake(202);

const guildTarget = {
  provider: "discord",
  kind: "discord_guild",
  id: GUILD_ID,
} as const;
const roleTarget = (id: string) =>
  ({ provider: "discord", kind: "discord_role", id }) as const;

function targetState(
  kind: TargetState["target"]["kind"],
  metadata: Record<string, unknown>,
): TargetState {
  return {
    id: "t",
    target: { provider: "discord", kind, id: "x" },
    label: "x",
    parentExternalId: null,
    metadata,
    manageable: true,
    delegationDisabled: false,
    deletedAt: null,
    seenAt: new Date(),
  };
}

async function run(kind: ExecutableOperation["kind"] = "add") {
  return discordProvider.execute(
    operation({
      kind,
      target:
        kind === "add" || kind === "remove"
          ? roleTarget(FRONTEND)
          : guildTarget,
    }),
    { triggeredByMemberId: null },
  );
}

function operation(
  overrides: Partial<ExecutableOperation> = {},
): ExecutableOperation {
  return {
    id: "op-1",
    attempt: 1,
    actual: null,
    provider: "discord",
    kind: "add",
    target: roleTarget(FRONTEND),
    account: {
      accountId: "acc-1",
      externalId: JAN,
      handle: "jan",
      displayName: null,
    },
    memberId: "member-1",
    level: null,
    previousLevel: null,
    grantee: null,
    precondition: null,
    requires: "board",
    reasons: ["status: aktywny"],
    ...overrides,
  };
}

function failed(result: OperationResult) {
  if (result.status !== "failed") {
    throw new Error("expected a failure");
  }
  return result;
}

function check(
  health: Awaited<ReturnType<typeof discordProvider.getHealth>>,
  key: string,
) {
  const found = health.checks.find((candidate) => candidate.key === key);
  if (found === undefined) {
    throw new Error(`no check ${key}`);
  }
  return found;
}

describe("discord provider", () => {
  beforeEach(() => {
    resetFakeGuild();
    addRole(FRONTEND, "Frontend", { position: 10 });
    addRole(BACKEND, "Backend", { position: 11 });
  });

  describe("provider definition", () => {
    it("is registered for production", () => {
      expect(builtInProviders).toContain(discordProvider);
      expect(getAccessProvider("discord")).toBe(discordProvider);
    });

    it("declares what the planner has to respect", () => {
      expect(discordProvider.capabilities).toEqual({
        inviteWithoutAccount: true,
        addRequiresMembership: true,
        scanObservesInvites: false,
        inviteProducesLink: true,
      });
    });

    it("uses the configured guild as its root and default rule", () => {
      expect(discordProvider.isConfigured()).toBe(true);
      expect(discordProvider.getRootTarget()).toEqual(guildTarget);
      expect(discordProvider.defaultRules()).toEqual([
        {
          subjectType: "member_status",
          subjectId: null,
          statuses: ["new", "active", "honorary"],
          target: guildTarget,
          targetLabel: "Serwer Discord",
          level: null,
        },
      ]);
    });

    it.each<[string, TargetState["target"]["kind"], bigint | null, boolean]>([
      ["Manage Roles", "discord_role", DiscordPermission.MANAGE_ROLES, true],
      [
        "Kick Members beyond 2^31",
        "discord_role",
        DiscordPermission.KICK_MEMBERS | (1n << 40n),
        true,
      ],
      [
        "View Channel only",
        "discord_role",
        DiscordPermission.VIEW_CHANNEL,
        false,
      ],
      ["no permissions recorded", "discord_role", null, false],
      [
        "the guild itself",
        "discord_guild",
        DiscordPermission.ADMINISTRATOR,
        false,
      ],
    ])("elevated permissions: %s", (_name, kind, permissions, expected) => {
      const metadata =
        permissions === null ? {} : { permissions: String(permissions) };

      expect(
        discordProvider.targetHasElevatedPermissions?.(
          targetState(kind, metadata),
        ),
      ).toBe(expected);
    });
  });

  describe("scan", () => {
    it("builds accounts, memberships and targets from a full scan", async () => {
      addMember(JAN, "jan.kowalski", {
        globalName: "Jan K.",
        nick: "Janek",
        roleIds: [FRONTEND, BACKEND],
      });
      addMember(ANNA, "anna", { roleIds: [] });

      const result = await discordProvider.scan({ kind: "full" });

      expect(result.stats).toEqual({ members: 4, roles: 3 });
      const jan = result.accounts.find(({ externalId }) => externalId === JAN);
      expect(jan).toMatchObject({
        handle: "jan.kowalski",
        displayName: "Janek",
        isBot: false,
        isOwner: false,
        avatarUrl: null,
      });
      expect(jan?.matchHints).toEqual([
        { field: "discordHandle", value: JAN, authoritative: true },
        { field: "discordHandle", value: "jan.kowalski", authoritative: false },
        { field: "fullName", value: "Jan K.", authoritative: false },
        { field: "fullName", value: "Janek", authoritative: false },
      ]);
      expect(
        result.accounts.find(({ externalId }) => externalId === BOT_ID),
      ).toMatchObject({ isBot: true, matchHints: [] });
      expect(
        result.accounts.find(({ externalId }) => externalId === OWNER_ID),
      ).toMatchObject({ isOwner: true });

      const held = result.memberships
        .filter(({ accountExternalId }) => accountExternalId === JAN)
        .map(
          ({ targetKind, targetId, state }) =>
            `${targetKind}:${targetId}:${state}`,
        );
      expect(held).toEqual([
        `discord_guild:${GUILD_ID}:member`,
        `discord_role:${FRONTEND}:member`,
        `discord_role:${BACKEND}:member`,
      ]);
    });

    it("lists the guild and its roles without @everyone", async () => {
      const result = await discordProvider.scan({ kind: "full" });

      expect(
        result.targets.map(({ kind, externalId }) => `${kind}:${externalId}`),
      ).toEqual([
        `discord_guild:${GUILD_ID}`,
        `discord_role:${BOT_ROLE_ID}`,
        `discord_role:${FRONTEND}`,
        `discord_role:${BACKEND}`,
      ]);
      const frontend = result.targets.find(
        ({ externalId }) => externalId === FRONTEND,
      );
      expect(frontend).toMatchObject({
        label: "Frontend",
        parentExternalId: GUILD_ID,
        manageable: true,
        metadata: { position: 10, permissions: "0", managed: false },
      });
    });

    it("marks roles above the bot and managed roles as not manageable", async () => {
      addRole(ADMIN_ROLE, "Zarząd", {
        position: 200,
        permissions: DiscordPermission.ADMINISTRATOR,
      });

      const targets = await discordProvider.listTargets("discord_role");
      const manageable = Object.fromEntries(
        targets.map(({ label, manageable: can }) => [label, can]),
      );

      expect(manageable).toEqual({
        HRownik: false,
        Frontend: true,
        Backend: true,
        Zarząd: false,
      });
      expect(
        targets.find(({ label }) => label === "Zarząd")?.metadata.permissions,
      ).toBe(String(DiscordPermission.ADMINISTRATOR));
    });

    it("marks every role as not manageable without Manage Roles", async () => {
      updateRole(BOT_ROLE_ID, { permissions: DiscordPermission.KICK_MEMBERS });

      const targets = await discordProvider.listTargets("discord_role");

      expect(targets.every(({ manageable }) => !manageable)).toBe(true);
    });

    it("lists nothing for kinds Discord does not have", async () => {
      expect(await discordProvider.listTargets("github_team")).toEqual([]);
      expect(await discordProvider.listTargets("discord_guild")).toHaveLength(
        1,
      );
    });

    it("scans single accounts and leaves out those who left", async () => {
      addMember(JAN, "jan", { roleIds: [FRONTEND] });

      const result = await discordProvider.scan({
        kind: "accounts",
        externalIds: [JAN, ANNA],
      });

      expect(result.accounts.map(({ externalId }) => externalId)).toEqual([
        JAN,
      ]);
      expect(result.memberships).toHaveLength(2);
      expect(result.targets).toEqual([]);
    });

    it("explains a missing members intent", async () => {
      failNext(
        "listGuildMembers",
        new DiscordApiError(
          403,
          null,
          `/guilds/${GUILD_ID}/members?limit=1000`,
          "Missing Access",
        ),
      );

      await expect(discordProvider.scan({ kind: "full" })).rejects.toThrow(
        "Server Members Intent",
      );
    });

    it("does not blame the intent for a forbidden single-member lookup", async () => {
      failNext(
        "getGuildMember",
        new DiscordApiError(
          403,
          null,
          `/guilds/${GUILD_ID}/members/${JAN}`,
          "",
        ),
      );

      await expect(
        discordProvider.scan({ kind: "accounts", externalIds: [JAN] }),
      ).rejects.toThrow("Bot nie ma dostępu do serwera");
    });

    it("explains a bot that cannot see the guild and a rate limit", async () => {
      failNext(
        "getDiscordGuild",
        new DiscordApiError(
          404,
          DiscordErrorCode.UNKNOWN_GUILD,
          `/guilds/${GUILD_ID}`,
          "",
        ),
      );
      await expect(discordProvider.scan({ kind: "full" })).rejects.toThrow(
        "Bot nie ma dostępu do serwera",
      );

      failNext(
        "getDiscordGuild",
        new DiscordRateLimitError("/guilds", 30_000, {
          global: false,
          scope: null,
        }),
      );
      await expect(discordProvider.scan({ kind: "full" })).rejects.toThrow(
        "ograniczył liczbę zapytań",
      );
    });
  });

  describe("health", () => {
    it("is ok when everything works", async () => {
      const health = await discordProvider.getHealth();

      expect(health.status).toBe("ok");
      expect(health.checks.map(({ key, ok }) => `${key}:${ok}`)).toEqual([
        "token:true",
        "guild:true",
        "intent:true",
        "scan:true",
        "invites:true",
        "roles:true",
        "kick:true",
      ]);
    });

    it("reports an unconfigured integration", async () => {
      const discord = await import("@/lib/integrations/discord");
      const spy = vi
        .spyOn(discord, "isDiscordConfigured")
        .mockReturnValue(false);

      const health = await discordProvider.getHealth();
      spy.mockRestore();

      expect(health.status).toBe("unconfigured");
      expect(health.checks).toEqual([]);
    });

    it("flags an invalid token and skips the dependent checks", async () => {
      failNext(
        "getCurrentApplication",
        new DiscordApiError(
          401,
          null,
          "/applications/@me",
          "401: Unauthorized",
        ),
      );

      const health = await discordProvider.getHealth();

      expect(health.status).toBe("error");
      expect(check(health, "token").ok).toBe(false);
      expect(check(health, "token").detail).toContain("Token bota");
      expect(health.checks.filter(({ ok }) => ok)).toEqual([]);
      expect(health.checks).toHaveLength(7);
    });

    it("flags a bot that is not on the server", async () => {
      fakeGuild.members.delete(BOT_ID);

      const health = await discordProvider.getHealth();

      expect(health.status).toBe("error");
      expect(check(health, "guild").ok).toBe(false);
      expect(check(health, "scan").detail).toContain("bota nie ma na serwerze");
      expect(check(health, "roles").ok).toBe(false);
    });

    it("flags a disabled members intent", async () => {
      fakeGuild.applicationFlags = 0;

      const health = await discordProvider.getHealth();

      expect(health.status).toBe("error");
      expect(check(health, "intent").detail).toContain("Server Members Intent");
      expect(check(health, "scan")).toMatchObject({ ok: false });
      expect(check(health, "invites").ok).toBe(true);
    });

    it("accepts the limited members intent", async () => {
      fakeGuild.applicationFlags = 1 << 15;

      expect(check(await discordProvider.getHealth(), "intent").ok).toBe(true);
    });

    it("names the permissions missing for each capability", async () => {
      updateRole(BOT_ROLE_ID, { permissions: DiscordPermission.VIEW_CHANNEL });

      const health = await discordProvider.getHealth();

      expect(health.status).toBe("degraded");
      expect(check(health, "invites").detail).toBe(
        "Na kanale zaproszeń brakuje uprawnień: „Tworzenie zaproszeń”.",
      );
      expect(check(health, "roles").detail).toBe(
        "Brakuje uprawnienia „Zarządzanie rolami”.",
      );
      expect(check(health, "kick").detail).toBe(
        "Brakuje uprawnienia „Wyrzucanie członków”.",
      );
    });

    it("applies channel overwrites to the invite permissions", async () => {
      fakeGuild.channelOverwrites = [
        {
          id: BOT_ROLE_ID,
          type: OVERWRITE_TYPE_ROLE,
          allow: "0",
          deny: String(
            DiscordPermission.CREATE_INSTANT_INVITE |
              DiscordPermission.VIEW_CHANNEL,
          ),
        },
      ];

      const health = await discordProvider.getHealth();

      expect(check(health, "invites")).toMatchObject({
        ok: false,
        detail:
          "Na kanale zaproszeń brakuje uprawnień: „Tworzenie zaproszeń”, „Wyświetlanie kanału”.",
      });
      expect(health.status).toBe("degraded");
    });

    it("lets an overwrite grant what the guild role lacks", async () => {
      updateRole(BOT_ROLE_ID, {
        permissions:
          DiscordPermission.MANAGE_ROLES | DiscordPermission.KICK_MEMBERS,
      });
      fakeGuild.channelOverwrites = [
        {
          id: BOT_ROLE_ID,
          type: OVERWRITE_TYPE_ROLE,
          allow: String(
            DiscordPermission.CREATE_INSTANT_INVITE |
              DiscordPermission.VIEW_CHANNEL,
          ),
          deny: "0",
        },
      ];

      expect(check(await discordProvider.getHealth(), "invites").ok).toBe(true);
    });

    it("flags a missing or foreign invite channel", async () => {
      fakeGuild.inviteChannelConfigured = false;
      expect(
        check(await discordProvider.getHealth(), "invites").detail,
      ).toContain("DISCORD_INVITE_CHANNEL_ID");

      fakeGuild.inviteChannelConfigured = true;
      fakeGuild.channelGuildId = snowflake(999);
      expect(check(await discordProvider.getHealth(), "invites").detail).toBe(
        "Kanał zaproszeń należy do innego serwera.",
      );

      fakeGuild.channelGuildId = GUILD_ID;
      failNext(
        "getChannel",
        new DiscordApiError(
          403,
          DiscordErrorCode.MISSING_ACCESS,
          `/channels/${INVITE_CHANNEL_ID}`,
          "",
        ),
      );
      expect(
        check(await discordProvider.getHealth(), "invites").detail,
      ).toContain("nie widzi kanału");
    });

    it("reports which roles sit above the bot", async () => {
      addRole(ADMIN_ROLE, "Zarząd", { position: 200 });

      const roles = check(await discordProvider.getHealth(), "roles");

      expect(roles.ok).toBe(true);
      expect(roles.detail).toBe(
        "Bot może przydzielać 2 z 4 ról. Pozostałe są wyżej niż rola bota albo należą do integracji: HRownik, Zarząd.",
      );
    });

    it("flags a bot below every role", async () => {
      updateRole(FRONTEND, { position: 500 });
      updateRole(BACKEND, { position: 500 });

      const roles = check(await discordProvider.getHealth(), "roles");

      expect(roles.ok).toBe(false);
      expect(roles.detail).toContain("Przesuń rolę bota wyżej");
    });

    it("warns about an administrator bot", async () => {
      updateRole(BOT_ROLE_ID, {
        permissions: DEFAULT_BOT_PERMISSIONS | DiscordPermission.ADMINISTRATOR,
      });

      const health = await discordProvider.getHealth();

      expect(health.status).toBe("ok");
      expect(health.warnings).toEqual([
        expect.stringContaining("Administrator"),
      ]);
    });
  });

  describe("execute", () => {
    beforeEach(() => {
      addMember(JAN, "jan", { roleIds: [] });
    });

    it("creates a single-use invite for an account that is not on the server", async () => {
      const result = await discordProvider.execute(
        operation({
          kind: "invite",
          target: guildTarget,
          account: {
            accountId: null,
            externalId: ANNA,
            handle: "anna",
            displayName: null,
          },
        }),
        { triggeredByMemberId: null },
      );

      expect(result).toMatchObject({
        status: "succeeded",
        inviteUrl: "https://discord.gg/kod1",
        membership: { state: "invited" },
      });
      expect(fakeGuild.calls).toEqual(["invite"]);
    });

    it("creates an invite for a member without a linked account", async () => {
      const result = await discordProvider.execute(
        operation({ kind: "invite", target: guildTarget, account: null }),
        { triggeredByMemberId: null },
      );

      expect(result.status).toBe("succeeded");
      expect(result.status === "succeeded" ? result.inviteUrl : "").toContain(
        "discord.gg",
      );
    });

    it("does not invite an account that already joined", async () => {
      const result = await discordProvider.execute(
        operation({ kind: "invite", target: guildTarget }),
        { triggeredByMemberId: null },
      );

      expect(result).toMatchObject({
        status: "succeeded",
        membership: { state: "member" },
      });
      expect(fakeGuild.calls).toEqual([]);
    });

    it("fails an invite without a configured channel", async () => {
      fakeGuild.inviteChannelConfigured = false;

      const result = await discordProvider.execute(
        operation({ kind: "invite", target: guildTarget, account: null }),
        { triggeredByMemberId: null },
      );

      expect(failed(result)).toMatchObject({
        retryable: false,
        error: "Nie ustawiono kanału zaproszeń Discorda.",
      });
    });

    it("adds and removes roles", async () => {
      await discordProvider.execute(operation(), { triggeredByMemberId: null });
      expect(rolesOf(JAN)).toEqual([FRONTEND]);

      const removal = await discordProvider.execute(
        operation({ kind: "remove" }),
        {
          triggeredByMemberId: null,
        },
      );
      expect(removal.status).toBe("succeeded");
      expect(rolesOf(JAN)).toEqual([]);
    });

    it("kicks an account and treats an absent one as done", async () => {
      const kick = operation({
        kind: "remove_from_platform",
        target: guildTarget,
      });

      const first = await discordProvider.execute(kick, {
        triggeredByMemberId: null,
      });
      expect(first.status).toBe("succeeded");
      expect(fakeGuild.members.has(JAN)).toBe(false);
      expect(
        await discordProvider.execute(kick, { triggeredByMemberId: null }),
      ).toMatchObject({
        status: "succeeded",
        detail: "Konta nie było już na serwerze.",
      });
    });

    it("only forgets a cancelled invite locally", async () => {
      const result = await discordProvider.execute(
        operation({ kind: "cancel_invite", target: guildTarget }),
        { triggeredByMemberId: null },
      );

      expect(result.status).toBe("succeeded");
      expect(fakeGuild.calls).toEqual([]);
    });

    it("rejects operations Discord has no equivalent for", async () => {
      const result = await discordProvider.execute(
        operation({ kind: "set_level" }),
        {
          triggeredByMemberId: null,
        },
      );

      expect(failed(result).retryable).toBe(false);
    });

    it("fails a role grant for someone who left and drops their snapshot", async () => {
      const result = await discordProvider.execute(
        operation({
          account: {
            accountId: "acc-2",
            externalId: ANNA,
            handle: "anna",
            displayName: null,
          },
        }),
        { triggeredByMemberId: null },
      );

      expect(failed(result)).toMatchObject({
        retryable: false,
        error: "Konto nie jest już na serwerze Discord.",
        memberships: [
          { target: guildTarget, update: null },
          { target: roleTarget(FRONTEND), update: null },
        ],
      });
    });

    it("treats removing a deleted role as done and forgets it", async () => {
      failNext(
        "removeGuildMemberRole",
        new DiscordApiError(404, DiscordErrorCode.UNKNOWN_ROLE, "/roles", ""),
      );

      expect(await run("remove")).toEqual({
        status: "succeeded",
        detail: "Roli nie ma już na serwerze.",
        memberships: [{ target: roleTarget(FRONTEND), update: null }],
      });
    });

    it("never kicks the server owner", async () => {
      addMember(OWNER_ID, "owner");
      const result = await discordProvider.execute(
        operation({
          kind: "remove_from_platform",
          target: guildTarget,
          account: {
            accountId: null,
            externalId: OWNER_ID,
            handle: null,
            displayName: null,
          },
        }),
        { triggeredByMemberId: null },
      );

      expect(failed(result).retryable).toBe(false);
      expect(fakeGuild.calls).toEqual([]);
    });

    it("treats removing a role from someone who left as done", async () => {
      const result = await discordProvider.execute(
        operation({
          kind: "remove",
          account: {
            accountId: "acc-2",
            externalId: ANNA,
            handle: "anna",
            displayName: null,
          },
        }),
        { triggeredByMemberId: null },
      );

      expect(result).toMatchObject({
        status: "succeeded",
        memberships: [
          { target: guildTarget, update: null },
          { target: roleTarget(FRONTEND), update: null },
        ],
      });
    });

    it("needs a linked account for role and kick operations", async () => {
      for (const kind of ["add", "remove", "remove_from_platform"] as const) {
        const result = await discordProvider.execute(
          operation({ kind, account: null }),
          {
            triggeredByMemberId: null,
          },
        );
        expect(failed(result).retryable).toBe(false);
      }
    });

    describe("error mapping", () => {
      it("hands the rate limit's retry_after to the executor", async () => {
        failNext(
          "addGuildMemberRole",
          new DiscordRateLimitError("/roles", 42_000, {
            global: false,
            scope: "user",
          }),
        );

        expect(failed(await run())).toMatchObject({
          retryable: true,
          retryAfterMs: 42_000,
        });
      });

      it("retries Discord outages", async () => {
        failNext(
          "addGuildMemberRole",
          new DiscordApiError(503, null, "/roles", "unavailable"),
        );

        expect(failed(await run())).toMatchObject({ retryable: true });
      });

      it("retries network failures", async () => {
        failNext(
          "addGuildMemberRole",
          new DiscordNetworkError("/roles", new TypeError("fetch failed")),
        );
        failNext(
          "removeGuildMemberRole",
          new DiscordNetworkError("/roles", new Error("timeout")),
        );

        expect(failed(await run()).retryable).toBe(true);
        expect(failed(await run("remove")).retryable).toBe(true);
      });

      it.each([
        [
          "add",
          "addGuildMemberRole",
          403,
          DiscordErrorCode.MISSING_PERMISSIONS,
          "Zarządzanie rolami",
        ],
        ["add", "addGuildMemberRole", 403, null, "Zarządzanie rolami"],
        [
          "remove_from_platform",
          "removeGuildMember",
          403,
          DiscordErrorCode.MISSING_PERMISSIONS,
          "Wyrzucanie członków",
        ],
        [
          "invite",
          "createGuildInvite",
          403,
          DiscordErrorCode.MISSING_PERMISSIONS,
          "Tworzenie zaproszeń",
        ],
      ] as const)(
        "explains missing permissions for %s",
        async (kind, clientFunction, status, code, expected) => {
          failNext(
            clientFunction,
            new DiscordApiError(status, code, "/x", "Missing Permissions"),
          );

          const result = failed(
            kind === "invite"
              ? await discordProvider.execute(
                  operation({ kind, target: guildTarget, account: null }),
                  { triggeredByMemberId: null },
                )
              : await run(kind),
          );

          expect(result.retryable).toBe(false);
          expect(result.error).toContain(expected);
        },
      );

      it("does not retry a deleted role", async () => {
        failNext(
          "addGuildMemberRole",
          new DiscordApiError(
            404,
            DiscordErrorCode.UNKNOWN_ROLE,
            "/roles",
            "Unknown Role",
          ),
        );

        expect(failed(await run())).toMatchObject({
          retryable: false,
          error: "Tej roli nie ma już na serwerze Discord.",
        });
      });

      it("reports an invalid token without retrying", async () => {
        failNext(
          "addGuildMemberRole",
          new DiscordApiError(401, null, "/roles", "401: Unauthorized"),
        );

        const result = failed(await run());

        expect(result.retryable).toBe(false);
        expect(result.error).toContain("Token bota");
      });

      it("does not treat unrelated TypeErrors as network failures", async () => {
        failNext("addGuildMemberRole", new TypeError("x is not a function"));

        await expect(run()).rejects.toThrow("x is not a function");
      });

      it("does not guess about unknown errors", async () => {
        failNext("addGuildMemberRole", new RangeError("boom"));

        await expect(run()).rejects.toThrow("boom");
      });

      it("reports malformed ids without retrying", async () => {
        failNext("addGuildMemberRole", new DiscordInvalidIdError("user id"));

        expect(failed(await run())).toMatchObject({
          retryable: false,
          error: "Nieprawidłowe ID konta lub roli Discorda.",
        });
      });
    });
  });

  describe("readLiveState", () => {
    beforeEach(() => {
      addMember(JAN, "jan", { roleIds: [FRONTEND] });
    });

    it.each<[ExecutableOperation["kind"], string, string]>([
      ["add", FRONTEND, "applied"],
      ["add", BACKEND, "not_applied"],
      ["remove", BACKEND, "applied"],
      ["remove", FRONTEND, "not_applied"],
    ])("%s %s is %s", async (kind, roleId, expected) => {
      expect(
        await discordProvider.readLiveState?.(
          operation({ kind, target: roleTarget(roleId) }),
        ),
      ).toBe(expected);
    });

    it("lets execution report an account that left", async () => {
      const gone = {
        accountId: null,
        externalId: ANNA,
        handle: null,
        displayName: null,
      };

      expect(
        await discordProvider.readLiveState?.(operation({ account: gone })),
      ).toBe("not_applied");
      expect(
        await discordProvider.readLiveState?.(
          operation({
            kind: "remove_from_platform",
            target: guildTarget,
            account: gone,
          }),
        ),
      ).toBe("applied");
    });

    it("leaves invites and failed lookups to execution", async () => {
      expect(
        await discordProvider.readLiveState?.(
          operation({ kind: "invite", target: guildTarget }),
        ),
      ).toBe("unknown");
      expect(
        await discordProvider.readLiveState?.(operation({ account: null })),
      ).toBe("unknown");
      failNext(
        "getGuildMember",
        new DiscordApiError(500, null, "/members", ""),
      );
      expect(await discordProvider.readLiveState?.(operation())).toBe(
        "unknown",
      );
    });
  });
});
