import { env } from "@/env";
import type { DiscordPermissionOverwrite } from "@/lib/integrations/discord-permissions";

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

export function getDiscordInviteChannelId(): string | null {
  return getDiscordConfig()?.inviteChannelId ?? null;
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
  tags?: { bot_id?: string; integration_id?: string };
}

export interface DiscordUser {
  id: string;
  username: string;
  global_name: string | null;
  avatar: string | null;
  bot?: boolean;
}

export interface DiscordGuildMember {
  user: DiscordUser;
  nick: string | null;
  roles: string[];
  joined_at: string;
  pending?: boolean;
}

export interface DiscordBotMember {
  user: DiscordUser;
  roles: string[];
}

export interface DiscordApplication {
  id: string;
  flags: number;
}

export interface DiscordChannel {
  id: string;
  guild_id?: string;
  permission_overwrites: DiscordPermissionOverwrite[];
}

export interface DiscordInvite {
  code: string;
  url: string;
  expiresAt: Date | null;
}

export const DiscordErrorCode = {
  UNKNOWN_GUILD: 10_004,
  UNKNOWN_MEMBER: 10_007,
  UNKNOWN_ROLE: 10_011,
  UNKNOWN_USER: 10_013,
  MISSING_ACCESS: 50_001,
  MISSING_PERMISSIONS: 50_013,
} as const;

const GATEWAY_GUILD_MEMBERS = 1 << 14;
const GATEWAY_GUILD_MEMBERS_LIMITED = 1 << 15;

/** Whether the application may list guild members (privileged intent). */
export function hasGuildMembersIntent(flags: number): boolean {
  return (
    (flags & (GATEWAY_GUILD_MEMBERS | GATEWAY_GUILD_MEMBERS_LIMITED)) !== 0
  );
}

export class DiscordApiError extends Error {
  readonly status: number;
  /** Discord's JSON error code (see `DiscordErrorCode`), if any. */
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

  /** Worth trying again later: rate limited or a Discord-side failure. */
  get retryable(): boolean {
    return this.status === 429 || this.status >= 500;
  }
}

export class DiscordRateLimitError extends DiscordApiError {
  readonly retryAfterMs: number;
  readonly global: boolean;
  readonly scope: string | null;

  constructor(
    path: string,
    retryAfterMs: number,
    details: { global: boolean; scope: string | null },
  ) {
    super(429, null, path, `rate limited, retry after ${retryAfterMs} ms`);
    this.name = "DiscordRateLimitError";
    this.retryAfterMs = retryAfterMs;
    this.global = details.global;
    this.scope = details.scope;
  }
}

/** The request never got a response: DNS, connection reset, timeout. */
export class DiscordNetworkError extends Error {
  readonly path: string;

  constructor(path: string, cause: unknown) {
    super(`Discord API request to ${path} failed before a response`, {
      cause,
    });
    this.name = "DiscordNetworkError";
    this.path = path;
  }
}

function isNetworkFailure(error: unknown): boolean {
  if (error instanceof DOMException) {
    return error.name === "TimeoutError" || error.name === "AbortError";
  }
  // fetch reports connection problems as TypeError("fetch failed", { cause }).
  return error instanceof TypeError && error.message === "fetch failed";
}

export class DiscordInvalidIdError extends Error {
  constructor(label: string) {
    super(`Invalid Discord ${label}: expected a numeric snowflake id`);
    this.name = "DiscordInvalidIdError";
  }
}

const SNOWFLAKE = /^\d{17,20}$/;

// Ids end up in URL paths and ids may come from free-text input,
// so anything but digits could redirect the request (e.g. "../roles/1").
function assertSnowflake(id: string, label: string): void {
  if (!SNOWFLAKE.test(id)) {
    throw new DiscordInvalidIdError(label);
  }
}

const REQUEST_TIMEOUT_MS = 15_000;
const MAX_ATTEMPTS = 3;
const MAX_INLINE_WAIT_MS = 10_000;
const MEMBERS_PAGE_SIZE = 1000;
// 1000 pages of 1000 members: a safety stop for a misbehaving cursor.
const MAX_MEMBER_PAGES = 1000;
const MAX_AUDIT_REASON_LENGTH = 512;
const RETRYABLE_SERVER_STATUSES = new Set([500, 502, 503, 504]);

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

async function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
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

function encodeAuditReason(reason: string): string {
  // toWellFormed: truncation may split a surrogate pair, which would make
  // encodeURIComponent throw.
  return encodeURIComponent(
    reason.slice(0, MAX_AUDIT_REASON_LENGTH).toWellFormed(),
  );
}

// When a route reports an exhausted bucket, hold the next request on it
// until the bucket resets (only if that is short enough to wait inline).
const routeResetAt = new Map<string, number>();

async function waitForRouteReset(routeKey: string): Promise<void> {
  const resetAt = routeResetAt.get(routeKey);
  if (resetAt === undefined) {
    return;
  }
  routeResetAt.delete(routeKey);
  const waitMs = resetAt - Date.now();
  if (waitMs > 0) {
    await sleep(waitMs);
  }
}

function recordRouteLimit(routeKey: string, response: Response): void {
  if (response.headers.get("X-RateLimit-Remaining") !== "0") {
    return;
  }
  const resetAfterMs =
    Number(response.headers.get("X-RateLimit-Reset-After")) * 1000;
  if (
    !Number.isFinite(resetAfterMs) ||
    resetAfterMs <= 0 ||
    resetAfterMs > MAX_INLINE_WAIT_MS
  ) {
    return;
  }
  const now = Date.now();
  for (const [key, resetAt] of routeResetAt) {
    if (resetAt <= now) {
      routeResetAt.delete(key);
    }
  }
  routeResetAt.set(routeKey, now + resetAfterMs);
}

async function send(
  botToken: string,
  path: string,
  options: RequestOptions,
): Promise<unknown> {
  const headers: Record<string, string> = {
    Authorization: `Bot ${botToken}`,
  };
  if (options.body !== undefined) {
    headers["Content-Type"] = "application/json";
  }
  if (options.auditReason !== undefined) {
    headers["X-Audit-Log-Reason"] = encodeAuditReason(options.auditReason);
  }
  const routeKey = `${options.method ?? "GET"} ${path.split("?")[0]}`;

  for (let attempt = 1; ; attempt++) {
    await waitForRouteReset(routeKey);
    let response: Response;
    try {
      response = await fetch(`${DISCORD_API_BASE}${path}`, {
        method: options.method,
        headers,
        body:
          options.body === undefined ? undefined : JSON.stringify(options.body),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch (error) {
      throw isNetworkFailure(error)
        ? new DiscordNetworkError(path, error)
        : error;
    }

    if (response.status !== 429) {
      recordRouteLimit(routeKey, response);
    }
    const body = response.status === 204 ? null : await readJsonBody(response);

    if (response.ok) {
      return body;
    }

    if (response.status === 429) {
      const retryAfterMs = retryAfterMsOf(response, body);
      if (retryAfterMs > MAX_INLINE_WAIT_MS || attempt >= MAX_ATTEMPTS) {
        throw new DiscordRateLimitError(path, retryAfterMs, {
          global: isRecord(body) && body.global === true,
          scope: response.headers.get("X-RateLimit-Scope"),
        });
      }
      await sleep(retryAfterMs);
      continue;
    }

    if (
      RETRYABLE_SERVER_STATUSES.has(response.status) &&
      attempt < MAX_ATTEMPTS
    ) {
      await sleep(1000 * attempt);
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

async function discordRequest<T>(
  botToken: string,
  path: string,
  options: RequestOptions = {},
): Promise<T> {
  return (await send(botToken, path, options)) as T;
}

async function discordRequestVoid(
  botToken: string,
  path: string,
  options: RequestOptions = {},
): Promise<void> {
  await send(botToken, path, options);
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

export async function getCurrentApplication(): Promise<DiscordApplication> {
  const config = requireDiscordConfig();
  return discordRequest<DiscordApplication>(
    config.botToken,
    "/applications/@me",
  );
}

export async function getChannel(channelId: string): Promise<DiscordChannel> {
  assertSnowflake(channelId, "channel id");
  const config = requireDiscordConfig();
  return discordRequest<DiscordChannel>(
    config.botToken,
    `/channels/${channelId}`,
  );
}

export async function listGuildMembers(): Promise<DiscordGuildMember[]> {
  const config = requireDiscordConfig();
  const members: DiscordGuildMember[] = [];
  let after = "0";

  for (let pageNumber = 1; pageNumber <= MAX_MEMBER_PAGES; pageNumber++) {
    const page = await discordRequest<DiscordGuildMember[]>(
      config.botToken,
      guildPath(config, `/members?limit=${MEMBERS_PAGE_SIZE}&after=${after}`),
    );
    members.push(...page);
    const last = page.at(-1);
    if (page.length < MEMBERS_PAGE_SIZE || last === undefined) {
      return members;
    }
    if (BigInt(last.user.id) <= BigInt(after)) {
      throw new Error("Discord returned a members page that does not advance");
    }
    after = last.user.id;
  }
  throw new Error("Discord member list exceeded the page limit");
}

/** Returns `null` only for "Unknown Member"; other 404s are real failures. */
export async function getGuildMember(
  userId: string,
): Promise<DiscordGuildMember | null> {
  assertSnowflake(userId, "user id");
  const config = requireDiscordConfig();
  try {
    return await discordRequest<DiscordGuildMember>(
      config.botToken,
      guildPath(config, `/members/${userId}`),
    );
  } catch (error) {
    if (
      error instanceof DiscordApiError &&
      error.status === 404 &&
      error.code === DiscordErrorCode.UNKNOWN_MEMBER
    ) {
      return null;
    }
    throw error;
  }
}

/** Returns `null` when the bot is not a member of the configured guild. */
export async function getBotMember(): Promise<DiscordBotMember | null> {
  const config = requireDiscordConfig();
  const user = await discordRequest<DiscordUser>(config.botToken, "/users/@me");
  const member = await getGuildMember(user.id);
  return member === null ? null : { user, roles: member.roles };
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
  assertSnowflake(config.inviteChannelId, "invite channel id");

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

// createOnboardingInvite keeps its warn-and-skip behaviour for onboarding;
// it goes away with the access-sync migration.

/** Creates a single-use onboarding invite link to hand to a new member. */
export async function createOnboardingInvite(): Promise<string | null> {
  if (getDiscordConfig()?.inviteChannelId === undefined) {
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
  reason?: string,
): Promise<void> {
  assertSnowflake(discordUserId, "user id");
  assertSnowflake(roleId, "role id");
  const config = requireDiscordConfig();

  await discordRequestVoid(
    config.botToken,
    guildPath(config, `/members/${discordUserId}/roles/${roleId}`),
    { method: "PUT", auditReason: reason },
  );
}

export async function removeGuildMemberRole(
  discordUserId: string,
  roleId: string,
  reason?: string,
): Promise<void> {
  assertSnowflake(discordUserId, "user id");
  assertSnowflake(roleId, "role id");
  const config = requireDiscordConfig();

  await discordRequestVoid(
    config.botToken,
    guildPath(config, `/members/${discordUserId}/roles/${roleId}`),
    { method: "DELETE", auditReason: reason },
  );
}

/** Kicks a member from the guild. */
export async function removeGuildMember(
  discordUserId: string,
  reason?: string,
): Promise<void> {
  assertSnowflake(discordUserId, "user id");
  const config = requireDiscordConfig();
  await discordRequestVoid(
    config.botToken,
    guildPath(config, `/members/${discordUserId}`),
    { method: "DELETE", auditReason: reason },
  );
}
