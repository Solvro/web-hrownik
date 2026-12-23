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
import { selfLinkGithubAccount } from "@/lib/access/github-self-link";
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

const SECRET = "github-oauth-state.v1.test-client-secret";

const actor = vi.hoisted(() => ({ memberId: null as string | null }));
const appUrlOverride = vi.hoisted(() => ({
  value: undefined as string | undefined,
}));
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
          : ((key === "NEXT_PUBLIC_APP_URL"
              ? appUrlOverride.value
              : undefined) ?? Reflect.get(target, key)),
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
    appUrlOverride.value = undefined;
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

  it("requests a swap when the profile already has a different login", async () => {
    await db
      .update(member)
      .set({ githubUsername: "old-login" })
      .where(eq(member.id, memberId));
    mockGithub({ id: 505, login: "Brand-New" });
    expect(await runCallback(memberId)).toBe("swap");
    expect(await accountsOf(memberId)).toHaveLength(0);
    const row = await db.query.member.findFirst({
      where: eq(member.id, memberId),
    });
    expect(row?.githubUsername).toBe("old-login");
    const requests = await db.select().from(accessLinkRequest);
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({ externalId: "505", status: "pending" });
  });

  it("links normally when the profile login matches the account", async () => {
    await db
      .update(member)
      .set({ githubUsername: "JAN-K" })
      .where(eq(member.id, memberId));
    mockGithub({ id: 101, login: "jan-k" });
    expect(await runCallback(memberId)).toBe("linked");
    expect(await accountsOf(memberId)).toHaveLength(1);
  });

  it("is a no-op for the account that is already linked", async () => {
    mockGithub({ id: 101, login: "jan-k" });
    await runCallback(memberId);
    expect(await runCallback(memberId)).toBe("same");
    expect(await accountsOf(memberId)).toHaveLength(1);
    expect(await db.select().from(accessLinkRequest)).toHaveLength(0);
  });

  it("refreshes the profile when OAuth proves the same ID under a new login", async () => {
    mockGithub({ id: 101, login: "jan-k" });
    await runCallback(memberId);
    mockGithub({ id: 101, login: "jan-new" });
    expect(await runCallback(memberId)).toBe("same");
    expect(await accountsOf(memberId)).toEqual([
      expect.objectContaining({ externalId: "101", handle: "jan-new" }),
    ]);
    const profile1 = await db.query.member.findFirst({
      where: eq(member.id, memberId),
    });
    expect(profile1?.githubUsername).toBe("jan-new");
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

    // Asking again supersedes the open request.
    mockGithub({ id: 404, login: "jan-third" });
    await runCallback(memberId);
    const all = await db.select().from(accessLinkRequest);
    expect(all).toHaveLength(2);
    expect(all.find((row) => row.status === "pending")?.externalId).toBe("404");
    expect(all.find((row) => row.status === "superseded")?.externalId).toBe(
      "303",
    );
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

  it("lets exactly one of two concurrent links of the same account win", async () => {
    const other = await createTestMember("Anna Nowak", "active");
    const identity = {
      externalId: "707",
      handle: "racer",
      displayName: null,
      avatarUrl: "",
    };
    const outcomes = await Promise.all([
      selfLinkGithubAccount(memberId, identity),
      selfLinkGithubAccount(other, identity),
    ]);
    expect(outcomes.toSorted()).toStrictEqual(["linked", "taken"]);
    const owners = await db.query.externalAccount.findMany({
      where: eq(externalAccount.externalId, "707"),
    });
    expect(owners).toHaveLength(1);
  });

  it("approves a request only once and never after a rejection", async () => {
    mockGithub({ id: 101, login: "jan-k" });
    await runCallback(memberId);
    mockGithub({ id: 303, login: "jan-new" });
    await runCallback(memberId);
    actor.memberId = await getAdminMemberId();
    const request = await db.query.accessLinkRequest.findFirst();
    const id = request?.id ?? "";
    await rejectLinkRequest(id);
    await expect(commitLinkRequestApproval(id, {})).rejects.toThrow(
      "została już rozpatrzona",
    );
    await expect(rejectLinkRequest(id)).rejects.toThrow(
      "została już rozpatrzona",
    );
    const [kept] = await accountsOf(memberId);
    expect(kept.externalId).toBe("101");
  });

  it("refuses to approve once the account belongs to someone else", async () => {
    mockGithub({ id: 101, login: "jan-k" });
    await runCallback(memberId);
    mockGithub({ id: 303, login: "jan-new" });
    await runCallback(memberId);
    const other = await createTestMember("Anna Nowak", "active");
    await db.insert(externalAccount).values({
      provider: "github",
      externalId: "303",
      handle: "jan-new",
      memberId: other,
      disposition: "linked",
      linkSource: "manual",
    });
    actor.memberId = await getAdminMemberId();
    const request = await db.query.accessLinkRequest.findFirst();
    await expect(
      commitLinkRequestApproval(request?.id ?? "", {}),
    ).rejects.toThrow("już powiązane");
    const still = await db.query.accessLinkRequest.findFirst();
    expect(still?.status).toBe("pending");
    const [kept] = await accountsOf(memberId);
    expect(kept.externalId).toBe("101");
  });

  it("supersedes the older request and closes it when the account is already linked", async () => {
    mockGithub({ id: 101, login: "jan-k" });
    await runCallback(memberId);
    mockGithub({ id: 303, login: "jan-new" });
    await runCallback(memberId);
    mockGithub({ id: 404, login: "jan-third" });
    await runCallback(memberId);
    mockGithub({ id: 101, login: "jan-k" });
    await runCallback(memberId);
    const requests = await db.select().from(accessLinkRequest);
    const statuses = requests.map((request) => request.status).toSorted();
    expect(statuses).toStrictEqual(["superseded", "superseded"]);
  });

  it("clears the state cookie when the state does not match", async () => {
    mockGithub({ id: 101, login: "jan-k" });
    const { value } = createOAuthStateCookie(memberId, SECRET);
    const response = await callback(
      new Request(
        "http://localhost:3000/api/v1/github/oauth/callback?code=abc&state=forged",
        { headers: { cookie: `${GITHUB_OAUTH_COOKIE}=${value}` } },
      ),
    );
    const cleared = response.headers.get("set-cookie") ?? "";
    expect(cleared).toContain(`${GITHUB_OAUTH_COOKIE}=;`);
    expect(cleared.toLowerCase()).toMatch(/max-age=0|expires=/);
  });

  it("marks the state cookie Secure for an https app url", async () => {
    appUrlOverride.value = "https://hrownik.example";
    const response = await start();
    expect((response.headers.get("set-cookie") ?? "").toLowerCase()).toContain(
      "secure",
    );
    expect(response.headers.get("location")).toContain(
      "redirect_uri=https%3A%2F%2Fhrownik.example",
    );
  });

  it("reports a denied authorization", async () => {
    const calls = mockGithub({ id: 101, login: "jan-k" });
    expect(await runCallback(memberId, "error=access_denied&state=")).toBe(
      "denied",
    );
    expect(calls).toHaveLength(0);
  });

  it("sets an httpOnly lax state cookie on start", async () => {
    const response = await start();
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
    ).rejects.toThrow("Loginu GitHub nie zmienisz ręcznie");
    await updateMember(selfId, { githubUsername: "original" });
    const row = await db.query.member.findFirst({
      where: eq(member.id, selfId),
    });
    expect(row?.githubUsername).toBe("original");
  });

  it("lets the board edit its own login", async () => {
    const adminId = await getAdminMemberId();
    actor.memberId = adminId;
    await updateMember(adminId, { githubUsername: "board-self" }, {});
    const row = await db.query.member.findFirst({
      where: eq(member.id, adminId),
    });
    expect(row?.githubUsername).toBe("board-self");
    await db
      .update(member)
      .set({ githubUsername: null })
      .where(eq(member.id, adminId));
  });

  it("refuses a board edit that changes the linked account's login", async () => {
    actor.memberId = await getAdminMemberId();
    await db.insert(externalAccount).values({
      provider: "github",
      externalId: "777",
      handle: "original",
      memberId: selfId,
      disposition: "linked",
      linkSource: "oauth",
    });
    await expect(
      updateMember(selfId, { githubUsername: "other" }, {}),
    ).rejects.toThrow("Powiąż konto po loginie");
    await updateMember(selfId, { githubUsername: "ORIGINAL" }, {});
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
