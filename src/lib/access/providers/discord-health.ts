import type {
  DiscordBotMember,
  DiscordChannel,
  DiscordGuild,
} from "@/lib/integrations/discord";
import {
  DiscordApiError,
  getBotMember,
  getChannel,
  getCurrentApplication,
  getDiscordGuild,
  getDiscordInviteChannelId,
  hasGuildMembersIntent,
  isDiscordConfigured,
} from "@/lib/integrations/discord";
import {
  DiscordPermission,
  computeChannelPermissions,
  hasPermission,
} from "@/lib/integrations/discord-permissions";

import { assignableRoles, buildRoleTargets, describeBot } from "./discord-scan";
import type { ProviderHealth, ProviderHealthCheck } from "./types";

type Settled<T> = { ok: true; value: T } | { ok: false; error: unknown };

async function settle<T>(promise: Promise<T>): Promise<Settled<T>> {
  try {
    return { ok: true, value: await promise };
  } catch (error) {
    return { ok: false, error };
  }
}

interface RequiredPermission {
  flag: bigint;
  label: string;
}

const INVITE_PERMISSIONS: RequiredPermission[] = [
  {
    flag: DiscordPermission.CREATE_INSTANT_INVITE,
    label: "Tworzenie zaproszeń",
  },
  { flag: DiscordPermission.VIEW_CHANNEL, label: "Wyświetlanie kanału" },
];

const MAX_LISTED_ROLES = 8;

function missing(held: bigint, required: RequiredPermission[]): string[] {
  return required
    .filter(({ flag }) => (held & flag) !== flag)
    .map(({ label }) => `„${label}”`);
}

function quoted(labels: string[]): string {
  return labels.join(", ");
}

function check(
  key: string,
  label: string,
  ok: boolean,
  detail?: string,
): ProviderHealthCheck {
  return { key, label, ok, detail };
}

function isAccessDenied(error: unknown): boolean {
  return (
    error instanceof DiscordApiError &&
    (error.status === 403 || error.status === 404)
  );
}

function connectionDetail(error: unknown): string {
  return error instanceof DiscordApiError && error.status === 401
    ? "Token bota jest nieprawidłowy lub wygasł."
    : "Nie udało się połączyć z Discordem. Spróbuj ponownie za chwilę.";
}

function inviteCheck(
  guild: DiscordGuild,
  bot: DiscordBotMember,
  channel: Settled<DiscordChannel> | null,
): ProviderHealthCheck {
  const label = "Tworzenie zaproszeń";
  if (channel === null) {
    return check(
      "invites",
      label,
      false,
      "Nie ustawiono kanału zaproszeń (DISCORD_INVITE_CHANNEL_ID).",
    );
  }
  if (!channel.ok) {
    return check(
      "invites",
      label,
      false,
      isAccessDenied(channel.error)
        ? "Bot nie widzi kanału zaproszeń. Sprawdź jego ID i uprawnienia bota do kanału."
        : "Nie udało się sprawdzić kanału zaproszeń.",
    );
  }
  if (
    channel.value.guild_id !== undefined &&
    channel.value.guild_id !== guild.id
  ) {
    return check(
      "invites",
      label,
      false,
      "Kanał zaproszeń należy do innego serwera.",
    );
  }
  const { permissions } = describeBot(guild, bot);
  const effective = computeChannelPermissions(
    permissions,
    channel.value.permission_overwrites,
    { userId: bot.user.id, roleIds: bot.roles },
    guild.id,
  );
  const lacking = missing(effective, INVITE_PERMISSIONS);
  return check(
    "invites",
    label,
    lacking.length === 0,
    lacking.length === 0
      ? undefined
      : `Na kanale zaproszeń brakuje uprawnień: ${quoted(lacking)}.`,
  );
}

function roleCheck(guild: DiscordGuild, bot: DiscordBotMember) {
  const label = "Zarządzanie rolami";
  const { canManageRoles } = describeBot(guild, bot);
  if (!canManageRoles) {
    return check(
      "roles",
      label,
      false,
      "Brakuje uprawnienia „Zarządzanie rolami”.",
    );
  }
  const roles = buildRoleTargets(guild, bot);
  const blocked = roles.filter((role) => !role.manageable);
  if (roles.length > 0 && blocked.length === roles.length) {
    return check(
      "roles",
      label,
      false,
      "Wszystkie role są wyżej niż rola bota. Przesuń rolę bota wyżej w ustawieniach serwera.",
    );
  }
  const listed = blocked
    .slice(0, MAX_LISTED_ROLES)
    .map((role) => role.label)
    .join(", ");
  const more = blocked.length > MAX_LISTED_ROLES ? " i inne" : "";
  return check(
    "roles",
    label,
    true,
    blocked.length === 0
      ? `Bot może przydzielać wszystkie role (${roles.length}).`
      : `Bot może przydzielać ${roles.length - blocked.length} z ${roles.length} ról. Pozostałe są wyżej niż rola bota albo należą do integracji: ${listed}${more}.`,
  );
}

function checksForConnectedBot(
  guild: DiscordGuild,
  bot: DiscordBotMember,
  channel: Settled<DiscordChannel> | null,
): ProviderHealthCheck[] {
  const { permissions } = describeBot(guild, bot);
  const lackingKick = missing(permissions, [
    { flag: DiscordPermission.KICK_MEMBERS, label: "Wyrzucanie członków" },
  ]);
  return [
    inviteCheck(guild, bot, channel),
    roleCheck(guild, bot),
    check(
      "kick",
      "Usuwanie członków z serwera",
      lackingKick.length === 0,
      lackingKick.length === 0
        ? "Bot może usuwać osoby z rolą niższą niż jego własna."
        : `Brakuje uprawnienia ${quoted(lackingKick)}.`,
    ),
  ];
}

function unavailable(key: string, label: string, reason: string) {
  return check(key, label, false, `Nie da się sprawdzić: ${reason}`);
}

export async function getDiscordHealth(): Promise<ProviderHealth> {
  if (!isDiscordConfigured()) {
    return {
      status: "unconfigured",
      checks: [],
      warnings: [
        "Brakuje konfiguracji Discorda (DISCORD_BOT_TOKEN, DISCORD_GUILD_ID).",
      ],
    };
  }

  const application = await settle(getCurrentApplication());
  if (!application.ok) {
    const detail = connectionDetail(application.error);
    return {
      status: "error",
      checks: [
        check("token", "Token bota", false, detail),
        unavailable("guild", "Bot na serwerze", "brak połączenia z botem"),
        unavailable(
          "intent",
          "Server Members Intent",
          "brak połączenia z botem",
        ),
        unavailable(
          "scan",
          "Odczyt członków serwera",
          "brak połączenia z botem",
        ),
        unavailable(
          "invites",
          "Tworzenie zaproszeń",
          "brak połączenia z botem",
        ),
        unavailable("roles", "Zarządzanie rolami", "brak połączenia z botem"),
        unavailable(
          "kick",
          "Usuwanie członków z serwera",
          "brak połączenia z botem",
        ),
      ],
      warnings: [],
    };
  }

  const channelId = getDiscordInviteChannelId();
  const [guild, bot, channel] = await Promise.all([
    settle(getDiscordGuild()),
    settle(getBotMember()),
    channelId === null ? null : settle(getChannel(channelId)),
  ]);
  const connected =
    guild.ok && bot.ok && bot.value !== null
      ? { guild: guild.value, bot: bot.value }
      : null;
  const intent = hasGuildMembersIntent(application.value.flags);

  const checks: ProviderHealthCheck[] = [
    check("token", "Token bota", true),
    check(
      "guild",
      "Bot na serwerze",
      connected !== null,
      connected === null
        ? "Bota nie ma na serwerze. Dodaj go i sprawdź DISCORD_GUILD_ID."
        : undefined,
    ),
    check(
      "intent",
      "Server Members Intent",
      intent,
      intent
        ? undefined
        : "W Discord Developer Portal otwórz zakładkę Bot i włącz Server Members Intent.",
    ),
  ];
  const scanBlockers = [
    connected === null ? "bota nie ma na serwerze" : null,
    intent ? null : "wyłączony Server Members Intent",
  ].filter((reason) => reason !== null);
  checks.push(
    check(
      "scan",
      "Odczyt członków serwera",
      scanBlockers.length === 0,
      scanBlockers.length === 0
        ? undefined
        : `Skan nie jest teraz możliwy: ${scanBlockers.join(", ")}.`,
    ),
  );

  const warnings: string[] = [];
  if (connected === null) {
    const reason = "bota nie ma na serwerze";
    checks.push(
      unavailable("invites", "Tworzenie zaproszeń", reason),
      unavailable("roles", "Zarządzanie rolami", reason),
      unavailable("kick", "Usuwanie członków z serwera", reason),
    );
  } else {
    checks.push(
      ...checksForConnectedBot(connected.guild, connected.bot, channel),
    );
    const roleOf = new Map(
      assignableRoles(connected.guild).map((role) => [role.id, role]),
    );
    const hasAdministrator = connected.bot.roles.some((roleId) => {
      const role = roleOf.get(roleId);
      return (
        role !== undefined &&
        hasPermission(role.permissions, DiscordPermission.ADMINISTRATOR)
      );
    });
    if (hasAdministrator) {
      warnings.push(
        "Bot ma uprawnienie „Administrator”. Do synchronizacji wystarczą mu uprawnienia wymienione wyżej.",
      );
    }
  }

  const failed = (key: string) =>
    checks.find((candidate) => candidate.key === key)?.ok !== true;
  let status: ProviderHealth["status"] = "ok";
  if (failed("token") || failed("guild") || failed("scan")) {
    status = "error";
  } else if (failed("invites") || failed("roles") || failed("kick")) {
    status = "degraded";
  }
  return { status, checks, warnings };
}
