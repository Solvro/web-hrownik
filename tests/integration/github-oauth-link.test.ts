import { and, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  commitLinkRequestApproval,
  previewLinkRequestApproval,
  rejectLinkRequest,
} from "@/actions/github";
import { updateMember } from "@/actions/members";
import { GET as callback } from "@/app/api/v1/github/oauth/callback/route";
import { GET as start } from "@/app/api/v1/github/oauth/start/route";
import { db } from "@/db";
import { accessLinkRequest, externalAccount } from "@/db/schema/access";
import { member } from "@/db/schema/members";
import {
  GITHUB_OAUTH_COOKIE,
  createOAuthStateCookie,
  verifyOAuthStateCookie,
} from "@/lib/github-oauth";

import { createTestMember, resetAccessTables } from "./access-helpers";
import {
  createMemberWithoutGrants,
  getAdminMemberId,
  resetMembersAndSections,
} from "./helpers";

const SECRET = "test-client-secret";

const actor = vi.hoisted(() => ({ memberId: null as string | null }));
vi.mock("@/lib/current-member", async () => {
  const { getAdminMemberId: adminId } = await import("./helpers");
  return {
    getCurrentMember: async () => ({
      id: actor.memberId ?? (await adminId()),
    }),
  };
});
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/env", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/env")>();
  const overrides: Record<string, string> = {
    GITHUB_APP_CLIENT_ID: "client-id",
    GITHUB_APP_CLIENT_SECRET: "test-client-secret",
  };
  return {
    env: new Proxy(original.env, {
      get: (target, key): unknown =>
        typeof key === "string" && key in overrides
          ? overrides[key]
          : Reflect.get(target, key),
    }),
  };
});

/** Mocks GitHub's token and user endpoints for `user`; records every call. */
function mockGithub(user: { id: number; login: string; name?: string | null }) {
  const calls: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL) => {
      await Promise.resolve();
      const url = String(input);
      calls.push(url);
      if (url === "https://github.com/login/oauth/access_token") {
        return Response.json({ access_token: "gho_fake" });
      }
      if (url === "https://api.github.com/user") {
        return Response.json({
          ...user,
          name: user.name ?? null,
          avatar_url: "https://avatars.example/u.png",
        });
      }
      throw new Error(`unexpected request to ${url}`);
    }),
  );
  return calls;
}

async function runCallback(memberId: string, query = "code=abc&state=") {
  const { state, value } = createOAuthStateCookie(memberId, SECRET);
  const response = await callback(
    new Request(
      `http://localhost:3000/api/v1/github/oauth/callback?${query}${query.endsWith("state=") ? state : ""}`,
      {
        headers: { cookie: `${GITHUB_OAUTH_COOKIE}=${value}` },
      },
    ),
  );
  return new URL(response.headers.get("location") ?? "").searchParams.get(
    "github",
  );
}

async function accountsOf(memberId: string) {
  return db.query.externalAccount.findMany({
    where: and(
      eq(externalAccount.provider, "github"),
      eq(externalAccount.memberId, memberId),
    ),
  });
}

describe("github oauth self-linking", () => {
  let memberId: string;

  beforeEach(async () => {
    await resetAccessTables();
    await resetMembersAndSections();
    await db.delete(accessLinkRequest);
    memberId = await createTestMember("Jan Kowalski", "active");
    actor.memberId = memberId;
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    actor.memberId = null;
  });

  it("links an unknown account as oauth and sets the login", async () => {
    const calls = mockGithub({ id: 101, login: "jan-k" });
    expect(await runCallback(memberId)).toBe("linked");
    const [account] = await accountsOf(memberId);
    expect(account).toMatchObject({
      externalId: "101",
      handle: "jan-k",
      linkSource: "oauth",
      disposition: "linked",
    });
    const row = await db.query.member.findFirst({
      where: eq(member.id, memberId),
    });
    expect(row?.githubUsername).toBe("jan-k");
    expect(calls).toStrictEqual([
      "https://github.com/login/oauth/access_token",
      "https://api.github.com/user",
    ]);
  });

  it("is a no-op for the account that is already linked", async () => {
    mockGithub({ id: 101, login: "jan-k" });
    await runCallback(memberId);
    expect(await runCallback(memberId)).toBe("same");
    expect(await accountsOf(memberId)).toHaveLength(1);
    expect(await db.select().from(accessLinkRequest)).toHaveLength(0);
  });

  it("refuses an account linked to another member", async () => {
    const other = await createTestMember("Anna Nowak", "active");
    mockGithub({ id: 202, login: "anna" });
    actor.memberId = other;
    await runCallback(other);
    actor.memberId = memberId;
    expect(await runCallback(memberId)).toBe("taken");
    expect(await accountsOf(memberId)).toHaveLength(0);
  });

  it("creates a swap request instead of changing the linked account", async () => {
    mockGithub({ id: 101, login: "jan-k" });
    await runCallback(memberId);
    mockGithub({ id: 303, login: "jan-new", name: "Jan" });
    expect(await runCallback(memberId)).toBe("swap");

    const [account] = await accountsOf(memberId);
    expect(account.externalId).toBe("101");
    const requests = await db.select().from(accessLinkRequest);
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({
      memberId,
      externalId: "303",
      handle: "jan-new",
      status: "pending",
    });

    // Asking again replaces the open request.
    mockGithub({ id: 404, login: "jan-third" });
    await runCallback(memberId);
    const [only] = await db.select().from(accessLinkRequest);
    expect(only.externalId).toBe("404");
  });

  it("approving a swap links the new account; rejecting changes nothing", async () => {
    mockGithub({ id: 101, login: "jan-k" });
    await runCallback(memberId);
    mockGithub({ id: 303, login: "jan-new" });
    await runCallback(memberId);
    actor.memberId = await getAdminMemberId();

    const [request] = await db.select().from(accessLinkRequest);
    const preview = await previewLinkRequestApproval(request.id);
    expect(preview).toBeDefined();
    await commitLinkRequestApproval(request.id, {});

    const [account] = await accountsOf(memberId);
    expect(account).toMatchObject({ externalId: "303", linkSource: "oauth" });
    const row = await db.query.member.findFirst({
      where: eq(member.id, memberId),
    });
    expect(row?.githubUsername).toBe("jan-new");
    const decided = await db.query.accessLinkRequest.findFirst({
      where: eq(accessLinkRequest.id, request.id),
    });
    expect(decided?.status).toBe("approved");
    await expect(commitLinkRequestApproval(request.id, {})).rejects.toThrow();

    mockGithub({ id: 505, login: "jan-again" });
    actor.memberId = memberId;
    await runCallback(memberId);
    actor.memberId = await getAdminMemberId();
    const pending = await db.query.accessLinkRequest.findFirst({
      where: eq(accessLinkRequest.status, "pending"),
    });
    await rejectLinkRequest(pending?.id ?? "");
    const [kept] = await accountsOf(memberId);
    expect(kept.externalId).toBe("303");
    const rejected = await db.query.accessLinkRequest.findFirst({
      where: eq(accessLinkRequest.id, pending?.id ?? ""),
    });
    expect(rejected?.status).toBe("rejected");
  });

  it("rejects a bad, missing, foreign or expired state without calling GitHub", async () => {
    const calls = mockGithub({ id: 101, login: "jan-k" });
    const { value } = createOAuthStateCookie(memberId, SECRET);
    const badState = await callback(
      new Request(
        "http://localhost:3000/api/v1/github/oauth/callback?code=abc&state=forged",
        {
          headers: { cookie: `${GITHUB_OAUTH_COOKIE}=${value}` },
        },
      ),
    );
    expect(new URL(badState.headers.get("location") ?? "").search).toBe(
      "?github=error",
    );
    const noCookie = await callback(
      new Request(
        "http://localhost:3000/api/v1/github/oauth/callback?code=abc&state=x",
      ),
    );
    expect(new URL(noCookie.headers.get("location") ?? "").search).toBe(
      "?github=error",
    );
    expect(calls).toHaveLength(0);
    expect(await accountsOf(memberId)).toHaveLength(0);

    const issued = createOAuthStateCookie(memberId, SECRET, 0);
    expect(
      verifyOAuthStateCookie(issued.value, issued.state, memberId, SECRET, 0),
    ).toBe(true);
    expect(
      verifyOAuthStateCookie(
        issued.value,
        issued.state,
        memberId,
        SECRET,
        11 * 60_000,
      ),
    ).toBe(false);
    expect(
      verifyOAuthStateCookie(
        issued.value,
        issued.state,
        "someone-else",
        SECRET,
        0,
      ),
    ).toBe(false);
  });

  it("reports a denied authorization", async () => {
    const calls = mockGithub({ id: 101, login: "jan-k" });
    expect(await runCallback(memberId, "error=access_denied&state=")).toBe(
      "denied",
    );
    expect(calls).toHaveLength(0);
  });

  it("sets an httpOnly lax state cookie on start", async () => {
    const response = await start(
      new Request("http://localhost:3000/api/v1/github/oauth/start"),
    );
    const location = new URL(response.headers.get("location") ?? "");
    expect(location.origin + location.pathname).toBe(
      "https://github.com/login/oauth/authorize",
    );
    expect(location.searchParams.get("scope")).toBeNull();
    const setCookie = response.headers.get("set-cookie") ?? "";
    expect(setCookie).toContain(GITHUB_OAUTH_COOKIE);
    expect(setCookie.toLowerCase()).toContain("httponly");
    expect(setCookie.toLowerCase()).toContain("samesite=lax");
  });
});

describe("editing the GitHub login", () => {
  let selfId: string;

  beforeEach(async () => {
    await resetAccessTables();
    await resetMembersAndSections();
    selfId = await createMemberWithoutGrants();
    await db
      .update(member)
      .set({ githubUsername: "original" })
      .where(eq(member.id, selfId));
  });

  afterEach(() => {
    actor.memberId = null;
  });

  it("refuses a change by the profile owner but allows an unchanged value", async () => {
    actor.memberId = selfId;
    await expect(
      updateMember(selfId, { githubUsername: "someone-else" }),
    ).rejects.toThrow("Połącz GitHub");
    await updateMember(selfId, { githubUsername: "original" });
    const row = await db.query.member.findFirst({
      where: eq(member.id, selfId),
    });
    expect(row?.githubUsername).toBe("original");
  });

  it("lets the board change it", async () => {
    actor.memberId = await getAdminMemberId();
    await updateMember(selfId, { githubUsername: "set-by-board" }, {});
    const row = await db.query.member.findFirst({
      where: eq(member.id, selfId),
    });
    expect(row?.githubUsername).toBe("set-by-board");
  });
});
