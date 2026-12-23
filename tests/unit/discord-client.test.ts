import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  DiscordApiError,
  DiscordErrorCode,
  DiscordInvalidIdError,
  DiscordNetworkError,
  DiscordRateLimitError,
  addGuildMemberRole,
  createGuildInvite,
  getBotMember,
  getCurrentApplication,
  getGuildMember,
  hasGuildMembersIntent,
  listGuildMembers,
  removeGuildMember,
  searchGuildMembers,
} from "@/lib/integrations/discord";

const TOKEN = "secret-bot-token";
const GUILD = "111111111111111111";
const CHANNEL = "222222222222222222";
const USER = "333333333333333333";
const ROLE = "444444444444444444";

vi.mock("@/env", () => ({
  env: {
    DISCORD_BOT_TOKEN: "secret-bot-token",
    DISCORD_GUILD_ID: "111111111111111111",
    DISCORD_INVITE_CHANNEL_ID: "222222222222222222",
  },
}));

const fetchMock =
  vi.fn<(url: string, init?: RequestInit) => Promise<Response>>();

function json(body: unknown, init?: ResponseInit): Response {
  return Response.json(body, init);
}

// Each call needs a fresh Response because a body can only be read once.
function mockAlways(make: () => Response): void {
  // eslint-disable-next-line @typescript-eslint/require-await
  fetchMock.mockImplementation(async () => make());
}

function member(id: string) {
  return {
    user: { id, username: `user${id}`, global_name: null, avatar: null },
    nick: null,
    roles: [],
    joined_at: "2024-01-01T00:00:00.000Z",
  };
}

function memberPage(from: number, count: number) {
  return Array.from({ length: count }, (_, index) =>
    member(String(from + index)),
  );
}

function headersOf(call: number): Record<string, string> {
  return fetchMock.mock.calls[call][1]?.headers as Record<string, string>;
}

// Runs a request that sleeps, advancing fake time until it settles.
async function settle<T>(promise: Promise<T>): Promise<T> {
  const guarded = promise.then(
    (value) => ({ value }),
    (error: unknown) => ({ error }),
  );
  await vi.advanceTimersByTimeAsync(60_000);
  const result = await guarded;
  if ("error" in result) {
    throw result.error;
  }
  return result.value;
}

describe("discord client", () => {
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  describe("listGuildMembers", () => {
    it("paginates until a short page", async () => {
      fetchMock
        .mockResolvedValueOnce(json(memberPage(1, 1000)))
        .mockResolvedValueOnce(json(memberPage(1001, 5)));

      const members = await listGuildMembers();

      expect(members).toHaveLength(1005);
      const urls = fetchMock.mock.calls.map(([url]) => url);
      expect(urls[0]).toContain(`/guilds/${GUILD}/members?limit=1000&after=0`);
      expect(urls[1]).toContain("limit=1000&after=1000");
    });

    it("stops on an empty page after an exactly full one", async () => {
      fetchMock
        .mockResolvedValueOnce(json(memberPage(1, 1000)))
        .mockResolvedValueOnce(json([]));

      await expect(listGuildMembers()).resolves.toHaveLength(1000);
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });
  });

  describe("listGuildMembers safety", () => {
    it("throws when the cursor does not advance", async () => {
      mockAlways(() => json(memberPage(1, 1000)));

      await expect(listGuildMembers()).rejects.toThrow("does not advance");
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });
  });

  describe("network failures", () => {
    it("wraps connection failures and timeouts", async () => {
      fetchMock.mockRejectedValueOnce(
        new TypeError("fetch failed", { cause: new Error("ECONNRESET") }),
      );
      await expect(getGuildMember(USER)).rejects.toBeInstanceOf(
        DiscordNetworkError,
      );

      fetchMock.mockRejectedValueOnce(
        new DOMException("timed out", "TimeoutError"),
      );
      await expect(getGuildMember(USER)).rejects.toBeInstanceOf(
        DiscordNetworkError,
      );
    });

    it("lets unrelated errors through", async () => {
      fetchMock.mockRejectedValueOnce(new TypeError("x is not a function"));

      const error = await getGuildMember(USER).catch(
        (error_: unknown) => error_,
      );

      expect(error).toBeInstanceOf(TypeError);
      expect(error).not.toBeInstanceOf(DiscordNetworkError);
    });
  });

  describe("searchGuildMembers", () => {
    it("encodes the query", async () => {
      fetchMock.mockResolvedValueOnce(json([]));

      await searchGuildMembers("a b&c=ł", 5);

      const [url] = fetchMock.mock.calls[0];
      expect(url).toContain("/members/search?query=a+b%26c%3D%C5%82&limit=5");
    });
  });

  describe("getGuildMember", () => {
    it("returns null for Unknown Member", async () => {
      mockAlways(() =>
        json(
          { code: DiscordErrorCode.UNKNOWN_MEMBER, message: "Unknown Member" },
          { status: 404 },
        ),
      );

      await expect(getGuildMember(USER)).resolves.toBeNull();
    });

    it("throws for other 404s", async () => {
      mockAlways(() =>
        json(
          { code: DiscordErrorCode.UNKNOWN_GUILD, message: "Unknown Guild" },
          { status: 404 },
        ),
      );

      await expect(getGuildMember(USER)).rejects.toMatchObject({
        status: 404,
        code: DiscordErrorCode.UNKNOWN_GUILD,
      });
    });
  });

  describe("getBotMember", () => {
    it("returns the bot's roles, or null when it is not in the guild", async () => {
      fetchMock
        .mockResolvedValueOnce(json(member(USER).user))
        .mockResolvedValueOnce(json({ ...member(USER), roles: [ROLE] }));
      await expect(getBotMember()).resolves.toMatchObject({ roles: [ROLE] });

      fetchMock
        .mockResolvedValueOnce(json(member(USER).user))
        .mockResolvedValueOnce(
          json(
            {
              code: DiscordErrorCode.UNKNOWN_MEMBER,
              message: "Unknown Member",
            },
            { status: 404 },
          ),
        );
      await expect(getBotMember()).resolves.toBeNull();
    });
  });

  describe("intents", () => {
    it("detects the guild members intent flags", async () => {
      expect(hasGuildMembersIntent(1 << 14)).toBe(true);
      expect(hasGuildMembersIntent(1 << 15)).toBe(true);
      expect(hasGuildMembersIntent(1 << 12)).toBe(false);

      fetchMock.mockResolvedValueOnce(json({ id: "1", flags: 1 << 14 }));
      await expect(getCurrentApplication()).resolves.toMatchObject({
        flags: 1 << 14,
      });
      expect(fetchMock.mock.calls[0][0]).toContain("/applications/@me");
    });
  });

  describe("createGuildInvite", () => {
    it("sends the invite options and parses expires_at", async () => {
      fetchMock.mockResolvedValueOnce(
        json({ code: "abc", expires_at: "2030-01-01T00:00:00.000Z" }),
      );

      const invite = await createGuildInvite({
        maxAge: 3600,
        maxUses: 1,
        unique: true,
      });

      expect(invite).toEqual({
        code: "abc",
        url: "https://discord.gg/abc",
        expiresAt: new Date("2030-01-01T00:00:00.000Z"),
      });
      const [url, init] = fetchMock.mock.calls[0];
      expect(url).toBe(
        `https://discord.com/api/v10/channels/${CHANNEL}/invites`,
      );
      expect(init?.method).toBe("POST");
      expect(JSON.parse(init?.body as string)).toEqual({
        max_age: 3600,
        max_uses: 1,
        unique: true,
      });
      expect(headersOf(0)["Content-Type"]).toBe("application/json");
    });

    it("returns a null expiry for invites that never expire", async () => {
      fetchMock.mockResolvedValueOnce(json({ code: "abc", expires_at: null }));

      const invite = await createGuildInvite({
        maxAge: 0,
        maxUses: 0,
        unique: false,
      });

      expect(invite.expiresAt).toBeNull();
    });
  });

  describe("rate limits and retries", () => {
    it("retries after a short wait", async () => {
      fetchMock
        .mockResolvedValueOnce(json({ retry_after: 1.5 }, { status: 429 }))
        .mockResolvedValueOnce(json(member(USER)));

      const promise = getGuildMember(USER);
      await vi.advanceTimersByTimeAsync(1499);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(1);

      const found = await promise;
      expect(found?.user.id).toBe(USER);
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it("falls back to the Retry-After header", async () => {
      fetchMock
        .mockResolvedValueOnce(
          new Response("", { status: 429, headers: { "Retry-After": "2" } }),
        )
        .mockResolvedValueOnce(json(member(USER)));

      const promise = getGuildMember(USER);
      await vi.advanceTimersByTimeAsync(1999);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(1);

      await promise;
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it("throws with retryAfterMs when the wait is too long", async () => {
      mockAlways(() => json({ retry_after: 30 }, { status: 429 }));

      const error = await getGuildMember(USER).catch(
        (error_: unknown) => error_,
      );

      expect(error).toBeInstanceOf(DiscordRateLimitError);
      expect((error as DiscordRateLimitError).retryAfterMs).toBe(30_000);
      expect((error as DiscordRateLimitError).retryable).toBe(true);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it("reports global limits and scope", async () => {
      mockAlways(() =>
        Response.json(
          { retry_after: 60, global: true },
          {
            status: 429,
            headers: { "X-RateLimit-Scope": "global" },
          },
        ),
      );

      await expect(getGuildMember(USER)).rejects.toMatchObject({
        global: true,
        scope: "global",
        retryAfterMs: 60_000,
      });
    });

    it("gives up after 3 attempts", async () => {
      mockAlways(() => json({ retry_after: 1 }, { status: 429 }));

      await expect(settle(getGuildMember(USER))).rejects.toBeInstanceOf(
        DiscordRateLimitError,
      );
      expect(fetchMock).toHaveBeenCalledTimes(3);
    });

    it("retries 5xx with backoff, then succeeds", async () => {
      fetchMock
        .mockResolvedValueOnce(new Response("oops", { status: 502 }))
        .mockResolvedValueOnce(new Response("oops", { status: 503 }))
        .mockResolvedValueOnce(json(member(USER)));

      const promise = getGuildMember(USER);
      await vi.advanceTimersByTimeAsync(999);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(1);
      expect(fetchMock).toHaveBeenCalledTimes(2);
      await vi.advanceTimersByTimeAsync(1999);
      expect(fetchMock).toHaveBeenCalledTimes(2);
      await vi.advanceTimersByTimeAsync(1);

      await expect(promise).resolves.not.toBeNull();
    });

    it("throws a retryable error when 5xx persists", async () => {
      mockAlways(() => new Response("down", { status: 500 }));

      const error = await settle(getGuildMember(USER)).catch(
        (error_: unknown) => error_,
      );

      expect(error).toBeInstanceOf(DiscordApiError);
      expect((error as DiscordApiError).retryable).toBe(true);
      expect(fetchMock).toHaveBeenCalledTimes(3);
    });

    it("does not retry client errors", async () => {
      mockAlways(() =>
        json({ code: 50_013, message: "nope" }, { status: 403 }),
      );

      const error = await removeGuildMember(USER).catch(
        (error_: unknown) => error_,
      );

      expect((error as DiscordApiError).retryable).toBe(false);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it("waits for an exhausted bucket before the next request on the route", async () => {
      fetchMock
        .mockResolvedValueOnce(
          new Response(null, {
            status: 204,
            headers: {
              "X-RateLimit-Remaining": "0",
              "X-RateLimit-Reset-After": "2",
            },
          }),
        )
        .mockResolvedValueOnce(new Response(null, { status: 204 }));

      await addGuildMemberRole(USER, ROLE);
      const second = addGuildMemberRole(USER, ROLE);
      await vi.advanceTimersByTimeAsync(1999);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(1);
      await second;

      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it("sets a request timeout signal", async () => {
      fetchMock.mockResolvedValueOnce(json(member(USER)));

      await getGuildMember(USER);

      expect(fetchMock.mock.calls[0][1]?.signal).toBeInstanceOf(AbortSignal);
    });
  });

  describe("errors", () => {
    it("exposes status, code and path, and never leaks the token", async () => {
      mockAlways(() =>
        json(
          { code: DiscordErrorCode.MISSING_PERMISSIONS, message: "Missing" },
          { status: 403 },
        ),
      );

      const error = await removeGuildMember(USER).catch(
        (error_: unknown) => error_,
      );

      expect(error).toBeInstanceOf(DiscordApiError);
      const apiError = error as DiscordApiError;
      expect(apiError.status).toBe(403);
      expect(apiError.code).toBe(DiscordErrorCode.MISSING_PERMISSIONS);
      expect(apiError.path).toBe(`/guilds/${GUILD}/members/${USER}`);
      expect(apiError.message).not.toContain(TOKEN);
      expect(JSON.stringify(apiError)).not.toContain(TOKEN);
      expect(String(apiError.cause)).not.toContain(TOKEN);
    });
  });

  describe("snowflake validation", () => {
    it("rejects path traversal without calling fetch", async () => {
      await expect(removeGuildMember("../roles/1")).rejects.toBeInstanceOf(
        DiscordInvalidIdError,
      );
      await expect(getGuildMember("12/../x")).rejects.toBeInstanceOf(
        DiscordInvalidIdError,
      );
      await expect(addGuildMemberRole("abc", ROLE)).rejects.toBeInstanceOf(
        DiscordInvalidIdError,
      );
      await expect(addGuildMemberRole(USER, "../1")).rejects.toBeInstanceOf(
        DiscordInvalidIdError,
      );

      expect(fetchMock).not.toHaveBeenCalled();
    });
  });

  describe("mutations", () => {
    it("url-encodes the audit log reason and handles 204", async () => {
      fetchMock.mockResolvedValue(new Response(null, { status: 204 }));

      await removeGuildMember(USER, "Koniec członkostwa");

      const [url, init] = fetchMock.mock.calls[0];
      expect(url).toBe(
        `https://discord.com/api/v10/guilds/${GUILD}/members/${USER}`,
      );
      expect(init?.method).toBe("DELETE");
      expect(headersOf(0)["X-Audit-Log-Reason"]).toBe(
        "Koniec%20cz%C5%82onkostwa",
      );
      expect(headersOf(0).Authorization).toBe(`Bot ${TOKEN}`);
      expect(headersOf(0)["Content-Type"]).toBeUndefined();
    });

    it("sends a reason on role changes, capped at 512 characters", async () => {
      fetchMock.mockResolvedValue(new Response(null, { status: 204 }));

      await addGuildMemberRole(USER, ROLE, "ł".repeat(600));

      expect(headersOf(0)["X-Audit-Log-Reason"]).toBe(
        encodeURIComponent("ł".repeat(512)),
      );
    });
  });
});
