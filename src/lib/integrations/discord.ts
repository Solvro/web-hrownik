import { env } from "@/env";

const DISCORD_API_BASE = "https://discord.com/api/v10";

interface DiscordConfig {
  botToken: string;
  guildId: string;
  inviteChannelId: string | undefined;
}

function getDiscordConfig(): DiscordConfig | null {
  if (
    env.DISCORD_BOT_TOKEN === undefined ||
    env.DISCORD_GUILD_ID === undefined
  ) {
    return null;
  }
  return {
    botToken: env.DISCORD_BOT_TOKEN,
    guildId: env.DISCORD_GUILD_ID,
    inviteChannelId: env.DISCORD_INVITE_CHANNEL_ID,
  };
}

export function isDiscordConfigured(): boolean {
  return getDiscordConfig() !== null;
}

export function getDiscordGuildId(): string | null {
  return getDiscordConfig()?.guildId ?? null;
}

export interface DiscordGuild {
  id: string;
  name: string;
  owner_id: string;
  roles: DiscordRole[];
}

export interface DiscordRole {
  id: string;
  name: string;
  position: number;
  /** Permission bitfield as a decimal string (exceeds 2^53). */
  permissions: string;
  managed: boolean;
  color: number;
}

export interface DiscordUser {
  id: string;
  username: string;
  global_name: string | null;
  bot?: boolean;
}

export interface DiscordGuildMember {
  user: DiscordUser;
  nick: string | null;
  roles: string[];
  joined_at: string;
}

export interface DiscordBotMember {
  user: DiscordUser;
  roles: string[];
}

export interface DiscordInvite {
  code: string;
  url: string;
  expiresAt: Date | null;
}

export class DiscordApiError extends Error {
  readonly status: number;
  /** Discord's JSON error code (e.g. 10007 unknown member), if any. */
  readonly code: number | null;
  readonly path: string;

  constructor(
    status: number,
    code: number | null,
    path: string,
    detail: string,
  ) {
    super(
      `Discord API request to ${path} failed: ${status}${code === null ? "" : ` (code ${code})`} ${detail}`.trim(),
    );
    this.name = "DiscordApiError";
    this.status = status;
    this.code = code;
    this.path = path;
  }
}

export class DiscordRateLimitError extends DiscordApiError {
  readonly retryAfterMs: number;

  constructor(path: string, retryAfterMs: number) {
    super(429, null, path, `rate limited, retry after ${retryAfterMs} ms`);
    this.name = "DiscordRateLimitError";
    this.retryAfterMs = retryAfterMs;
  }
}

/** Overridable in tests so retries do not really wait. */
export const discordRuntime = {
  sleep: async (ms: number): Promise<void> =>
    new Promise((resolve) => setTimeout(resolve, ms)),
};

const MAX_ATTEMPTS = 3;
const MAX_INLINE_WAIT_MS = 10_000;
const MEMBERS_PAGE_SIZE = 1000;

interface RequestOptions {
  method?: string;
  body?: unknown;
  auditReason?: string;
}

function requireDiscordConfig(): DiscordConfig {
  const config = getDiscordConfig();
  if (config === null) {
    throw new Error("Discord integration is not configured");
  }
  return config;
}

async function readJsonBody(response: Response): Promise<unknown> {
  const text = await response.text();
  if (text === "") {
    return null;
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function errorCodeOf(body: unknown): number | null {
  return isRecord(body) && typeof body.code === "number" ? body.code : null;
}

function errorDetailOf(body: unknown): string {
  if (isRecord(body) && typeof body.message === "string") {
    return body.message;
  }
  return typeof body === "string" ? body : "";
}

function retryAfterMsOf(response: Response, body: unknown): number {
  const fromBody = isRecord(body) ? body.retry_after : undefined;
  const seconds =
    typeof fromBody === "number"
      ? fromBody
      : Number(response.headers.get("Retry-After"));
  return Number.isFinite(seconds) && seconds > 0
    ? Math.ceil(seconds * 1000)
    : 1000;
}

async function discordRequest<T>(
  botToken: string,
  path: string,
  options: RequestOptions = {},
): Promise<T> {
  const headers: Record<string, string> = {
    Authorization: `Bot ${botToken}`,
    "Content-Type": "application/json",
  };
  if (options.auditReason !== undefined) {
    headers["X-Audit-Log-Reason"] = encodeURIComponent(options.auditReason);
  }

  for (let attempt = 1; ; attempt++) {
    const response = await fetch(`${DISCORD_API_BASE}${path}`, {
      method: options.method,
      headers,
      body:
        options.body === undefined ? undefined : JSON.stringify(options.body),
    });

    if (response.status === 204) {
      return undefined as T;
    }
    const body = await readJsonBody(response);

    if (response.ok) {
      return body as T;
    }

    if (response.status === 429) {
      const retryAfterMs = retryAfterMsOf(response, body);
      if (retryAfterMs > MAX_INLINE_WAIT_MS || attempt >= MAX_ATTEMPTS) {
        throw new DiscordRateLimitError(path, retryAfterMs);
      }
      await discordRuntime.sleep(retryAfterMs);
      continue;
    }

    throw new DiscordApiError(
      response.status,
      errorCodeOf(body),
      path,
      errorDetailOf(body),
    );
  }
}

function guildPath(config: DiscordConfig, suffix = ""): string {
  return `/guilds/${config.guildId}${suffix}`;
}

export async function getDiscordGuild(): Promise<DiscordGuild> {
  const config = requireDiscordConfig();
  return discordRequest<DiscordGuild>(config.botToken, guildPath(config));
}

export async function listGuildRoles(): Promise<DiscordRole[]> {
  const config = requireDiscordConfig();
  return discordRequest<DiscordRole[]>(
    config.botToken,
    guildPath(config, "/roles"),
  );
}

export async function listGuildMembers(): Promise<DiscordGuildMember[]> {
  const config = requireDiscordConfig();
  const members: DiscordGuildMember[] = [];
  let after = "0";

  for (;;) {
    const page = await discordRequest<DiscordGuildMember[]>(
      config.botToken,
      guildPath(config, `/members?limit=${MEMBERS_PAGE_SIZE}&after=${after}`),
    );
    members.push(...page);
    const last = page.at(-1);
    if (page.length < MEMBERS_PAGE_SIZE || last === undefined) {
      return members;
    }
    after = last.user.id;
  }
}

/** Returns `null` when the user is not (or no longer) in the guild. */
export async function getGuildMember(
  userId: string,
): Promise<DiscordGuildMember | null> {
  const config = requireDiscordConfig();
  try {
    return await discordRequest<DiscordGuildMember>(
      config.botToken,
      guildPath(config, `/members/${userId}`),
    );
  } catch (error) {
    if (error instanceof DiscordApiError && error.status === 404) {
      return null;
    }
    throw error;
  }
}

export async function getBotMember(): Promise<DiscordBotMember> {
  const config = requireDiscordConfig();
  const user = await discordRequest<DiscordUser>(config.botToken, "/users/@me");
  const member = await getGuildMember(user.id);
  if (member === null) {
    throw new Error("Discord bot is not a member of the configured guild");
  }
  return { user, roles: member.roles };
}

export async function searchGuildMembers(
  query: string,
  limit = 10,
): Promise<DiscordGuildMember[]> {
  const config = requireDiscordConfig();
  const parameters = new URLSearchParams({ query, limit: String(limit) });
  return discordRequest<DiscordGuildMember[]>(
    config.botToken,
    guildPath(config, `/members/search?${parameters.toString()}`),
  );
}

export async function createGuildInvite(options: {
  maxAge: number;
  maxUses: number;
  unique: boolean;
}): Promise<DiscordInvite> {
  const config = requireDiscordConfig();
  if (config.inviteChannelId === undefined) {
    throw new Error("DISCORD_INVITE_CHANNEL_ID is not configured");
  }

  const invite = await discordRequest<{
    code: string;
    expires_at?: string | null;
  }>(config.botToken, `/channels/${config.inviteChannelId}/invites`, {
    method: "POST",
    body: {
      max_age: options.maxAge,
      max_uses: options.maxUses,
      unique: options.unique,
    },
  });
  return {
    code: invite.code,
    url: `https://discord.gg/${invite.code}`,
    expiresAt:
      invite.expires_at === undefined || invite.expires_at === null
        ? null
        : new Date(invite.expires_at),
  };
}

/** Creates a single-use onboarding invite link to hand to a new member. */
export async function createOnboardingInvite(): Promise<string | null> {
  const config = getDiscordConfig();
  if (config?.inviteChannelId === undefined) {
    console.warn(
      "Discord integration not configured, skipping onboarding invite creation",
    );
    return null;
  }

  const invite = await createGuildInvite({
    maxAge: 86_400,
    maxUses: 1,
    unique: true,
  });
  return invite.url;
}

export async function addGuildMemberRole(
  discordUserId: string,
  roleId: string,
): Promise<void> {
  const config = getDiscordConfig();
  if (config === null) {
    console.warn(
      `Discord integration not configured, skipping role grant for ${discordUserId}`,
    );
    return;
  }

  await discordRequest<undefined>(
    config.botToken,
    guildPath(config, `/members/${discordUserId}/roles/${roleId}`),
    { method: "PUT" },
  );
}

export async function removeGuildMemberRole(
  discordUserId: string,
  roleId: string,
): Promise<void> {
  const config = getDiscordConfig();
  if (config === null) {
    console.warn(
      `Discord integration not configured, skipping role revoke for ${discordUserId}`,
    );
    return;
  }

  await discordRequest<undefined>(
    config.botToken,
    guildPath(config, `/members/${discordUserId}/roles/${roleId}`),
    { method: "DELETE" },
  );
}

/** Kicks a member from the guild. */
export async function removeGuildMember(
  discordUserId: string,
  reason?: string,
): Promise<void> {
  const config = requireDiscordConfig();
  await discordRequest<undefined>(
    config.botToken,
    guildPath(config, `/members/${discordUserId}`),
    { method: "DELETE", auditReason: reason },
  );
}
