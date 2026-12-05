import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  DiscordApiError,
  DiscordRateLimitError,
  discordRuntime,
  getGuildMember,
  listGuildMembers,
  removeGuildMember,
} from "@/lib/integrations/discord";

const TOKEN = "secret-bot-token";

vi.mock("@/env", () => ({
  env: {
    DISCORD_BOT_TOKEN: "secret-bot-token",
    DISCORD_GUILD_ID: "guild1",
    DISCORD_INVITE_CHANNEL_ID: "chan1",
  },
}));

const fetchMock =
  vi.fn<(url: string, init?: RequestInit) => Promise<Response>>();
const sleepMock = vi.fn<(ms: number) => Promise<void>>();

function json(body: unknown, init?: ResponseInit): Response {
  return Response.json(body, init);
}

// Each call needs a fresh Response because a body can only be read once.
function mockRateLimitedForever(retryAfterSeconds: number): void {
  // eslint-disable-next-line @typescript-eslint/require-await
  fetchMock.mockImplementation(async () =>
    json({ retry_after: retryAfterSeconds }, { status: 429 }),
  );
}

function memberPage(from: number, count: number) {
  return Array.from({ length: count }, (_, index) => ({
    user: {
      id: String(from + index),
      username: `user${from + index}`,
      global_name: null,
    },
    nick: null,
    roles: [],
    joined_at: "2024-01-01T00:00:00.000Z",
  }));
}

describe("discord client", () => {
  beforeEach(() => {
    fetchMock.mockReset();
    sleepMock.mockReset().mockResolvedValue();
    vi.stubGlobal("fetch", fetchMock);
    vi.spyOn(discordRuntime, "sleep").mockImplementation(sleepMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  describe("listGuildMembers", () => {
    it("paginates until a short page", async () => {
      fetchMock
        .mockResolvedValueOnce(json(memberPage(1, 1000)))
        .mockResolvedValueOnce(json(memberPage(1001, 5)));

      const members = await listGuildMembers();

      expect(members).toHaveLength(1005);
      const urls = fetchMock.mock.calls.map(([url]) => url);
      expect(urls[0]).toContain("/guilds/guild1/members?limit=1000&after=0");
      expect(urls[1]).toContain("limit=1000&after=1000");
    });
  });

  describe("rate limits", () => {
    it("retries after a short wait", async () => {
      fetchMock
        .mockResolvedValueOnce(json({ retry_after: 1.5 }, { status: 429 }))
        .mockResolvedValueOnce(json(memberPage(1, 1)[0]));

      const member = await getGuildMember("1");

      expect(member?.user.id).toBe("1");
      expect(sleepMock).toHaveBeenCalledWith(1500);
    });

    it("falls back to the Retry-After header", async () => {
      fetchMock
        .mockResolvedValueOnce(
          new Response("", { status: 429, headers: { "Retry-After": "2" } }),
        )
        .mockResolvedValueOnce(json(memberPage(1, 1)[0]));

      await getGuildMember("1");

      expect(sleepMock).toHaveBeenCalledWith(2000);
    });

    it("throws with retryAfterMs when the wait is too long", async () => {
      mockRateLimitedForever(30);

      const error = await getGuildMember("1").catch(
        (error_: unknown) => error_,
      );

      expect(error).toBeInstanceOf(DiscordRateLimitError);
      expect((error as DiscordRateLimitError).retryAfterMs).toBe(30_000);
      expect(sleepMock).not.toHaveBeenCalled();
    });

    it("gives up after 3 attempts", async () => {
      mockRateLimitedForever(1);

      await expect(getGuildMember("1")).rejects.toBeInstanceOf(
        DiscordRateLimitError,
      );
      expect(fetchMock).toHaveBeenCalledTimes(3);
    });
  });

  describe("errors", () => {
    it("returns null for an unknown member", async () => {
      fetchMock.mockResolvedValue(
        json({ code: 10_007, message: "Unknown Member" }, { status: 404 }),
      );

      await expect(getGuildMember("1")).resolves.toBeNull();
    });

    it("exposes status, code and path without leaking the token", async () => {
      fetchMock.mockResolvedValue(
        json({ code: 50_013, message: "Missing Permissions" }, { status: 403 }),
      );

      const error = await removeGuildMember("42").catch(
        (error_: unknown) => error_,
      );

      expect(error).toBeInstanceOf(DiscordApiError);
      const apiError = error as DiscordApiError;
      expect(apiError.status).toBe(403);
      expect(apiError.code).toBe(50_013);
      expect(apiError.path).toBe("/guilds/guild1/members/42");
      expect(apiError.message).not.toContain(TOKEN);
    });
  });

  describe("removeGuildMember", () => {
    it("url-encodes the audit log reason and handles 204", async () => {
      fetchMock.mockResolvedValue(new Response(null, { status: 204 }));

      await removeGuildMember("42", "Koniec członkostwa");

      const [url, init] = fetchMock.mock.calls[0];
      expect(url).toBe("https://discord.com/api/v10/guilds/guild1/members/42");
      expect(init?.method).toBe("DELETE");
      const headers = init?.headers as Record<string, string>;
      expect(headers["X-Audit-Log-Reason"]).toBe(
        encodeURIComponent("Koniec członkostwa"),
      );
      expect(headers.Authorization).toBe(`Bot ${TOKEN}`);
    });
  });
});
