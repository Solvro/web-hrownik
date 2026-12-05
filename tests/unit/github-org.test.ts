import { Octokit } from "@octokit/rest";
import { describe, expect, it, vi } from "vitest";

import { getGithubOrgClient } from "@/lib/integrations/github";
import {
  cancelOrgInvitation,
  inviteToOrg,
  listOrgInvitations,
  listOrgMembers,
  listTeamImmediateMembers,
  listTeamRepos,
  removeOrgMember,
  setTeamMembership,
} from "@/lib/integrations/github-org";
import {
  GithubRateLimitError,
  applyGithubRateLimit,
} from "@/lib/integrations/github-rate-limit";

vi.mock("@/lib/integrations/github", () => ({
  getGithubOrgClient: vi.fn(),
  getGithubAppClient: vi.fn(),
}));

interface FakeResponse {
  status?: number;
  body?: unknown;
  headers?: Record<string, string>;
}

type Handler = (url: URL, init: RequestInit) => FakeResponse;

interface Fake {
  octokit: Octokit;
  calls: { method: string; url: URL; body: unknown }[];
  sleeps: number[];
}

function createFake(handler: Handler, now = () => 1_000_000): Fake {
  const calls: Fake["calls"] = [];
  const sleeps: number[] = [];
  const fakeFetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    await Promise.resolve();
    const url = new URL(input instanceof Request ? input.url : String(input));
    const requestInit = init ?? {};
    calls.push({
      method: requestInit.method ?? "GET",
      url,
      body:
        typeof requestInit.body === "string"
          ? (JSON.parse(requestInit.body) as unknown)
          : undefined,
    });
    const { status = 200, body, headers = {} } = handler(url, requestInit);
    return new Response(status === 204 ? null : JSON.stringify(body ?? {}), {
      status,
      headers: { "content-type": "application/json", ...headers },
    });
  };
  const octokit = new Octokit({ request: { fetch: fakeFetch } });
  applyGithubRateLimit(octokit, {
    sleep: async (ms) => {
      await Promise.resolve();
      sleeps.push(ms);
    },
    now,
  });
  vi.mocked(getGithubOrgClient).mockResolvedValue({ octokit, org: "acme" });
  return { octokit, calls, sleeps };
}

function nextLink(url: URL, page: number): string {
  const next = new URL(url);
  next.searchParams.set("page", String(page));
  return `<${next.toString()}>; rel="next"`;
}

function user(id: number, login: string) {
  return { id, login, avatar_url: `https://a/${login}`, type: "User" };
}

function edge(id: number, login: string, role: "MEMBER" | "MAINTAINER") {
  return { role, node: { databaseId: id, login } };
}

function limited(headers: Record<string, string>) {
  return { status: 403, body: { message: "rate limited" }, headers };
}

describe("listOrgMembers", () => {
  it("paginates, maps roles and prefers admin on duplicates", async () => {
    createFake((url) => {
      const role = url.searchParams.get("role");
      const page = Number(url.searchParams.get("page") ?? "1");
      if (role === "admin") {
        return { body: [user(1, "root")] };
      }
      if (page === 1) {
        return {
          body: [user(1, "root"), user(2, "alice")],
          headers: { link: nextLink(url, 2) },
        };
      }
      return { body: [{ ...user(3, "bot"), type: "Bot" }] };
    });

    expect(await listOrgMembers()).toEqual([
      {
        id: 1,
        login: "root",
        avatarUrl: "https://a/root",
        type: "User",
        role: "admin",
      },
      {
        id: 2,
        login: "alice",
        avatarUrl: "https://a/alice",
        type: "User",
        role: "member",
      },
      {
        id: 3,
        login: "bot",
        avatarUrl: "https://a/bot",
        type: "Bot",
        role: "member",
      },
    ]);
  });
});

describe("listOrgInvitations", () => {
  it("computes expiry as created + 7 days", async () => {
    createFake(() => ({
      body: [
        {
          id: 9,
          login: "bob",
          email: null,
          role: "direct_member",
          created_at: "2026-01-01T00:00:00Z",
        },
      ],
    }));
    const [invitation] = await listOrgInvitations();
    expect(invitation.expiresAt.toISOString()).toBe("2026-01-08T00:00:00.000Z");
    expect(invitation.inviteeLogin).toBe("bob");
  });
});

describe("inviteToOrg", () => {
  it("sends invitee_id", async () => {
    const fake = createFake(() => ({ status: 201, body: { id: 1 } }));
    expect(await inviteToOrg(42)).toEqual({ alreadyDone: false });
    expect(fake.calls[0]?.body).toEqual({ invitee_id: 42 });
  });

  it("treats 422 already-a-member as success", async () => {
    createFake(() => ({
      status: 422,
      body: {
        message: "Validation Failed",
        errors: [{ message: "Invitee is already a part of this organization" }],
      },
    }));
    expect(await inviteToOrg(42)).toEqual({ alreadyDone: true });
  });

  it("rethrows other 422 errors", async () => {
    createFake(() => ({
      status: 422,
      body: { message: "Validation Failed", errors: [{ message: "Nope" }] },
    }));
    await expect(inviteToOrg(42)).rejects.toMatchObject({ status: 422 });
  });
});

describe("idempotent removals", () => {
  it("treats 404 on member removal and invitation cancel as already done", async () => {
    createFake(() => ({ status: 404, body: { message: "Not Found" } }));
    expect(await removeOrgMember("ghost")).toEqual({ alreadyDone: true });
    expect(await cancelOrgInvitation(5)).toEqual({ alreadyDone: true });
  });

  it("reports a real removal", async () => {
    createFake(() => ({ status: 204 }));
    expect(await removeOrgMember("alice")).toEqual({ alreadyDone: false });
  });

  it("rethrows non-404 errors", async () => {
    createFake(() => ({ status: 500, body: { message: "boom" } }));
    await expect(removeOrgMember("alice")).rejects.toMatchObject({
      status: 500,
    });
  });
});

describe("teams", () => {
  it("returns pending state for non-members", async () => {
    const fake = createFake(() => ({
      body: { state: "pending", role: "member" },
    }));
    expect(await setTeamMembership("core", "newbie", "maintainer")).toEqual({
      state: "pending",
    });
    expect(fake.calls[0]?.body).toEqual({ role: "maintainer" });
  });

  it("picks the highest repo permission", async () => {
    createFake(() => ({
      body: [
        {
          id: 1,
          full_name: "acme/a",
          role_name: "write",
          permissions: {
            admin: false,
            maintain: true,
            push: true,
            triage: true,
            pull: true,
          },
        },
        {
          id: 2,
          full_name: "acme/b",
          role_name: "triage",
          permissions: {
            admin: false,
            maintain: false,
            push: false,
            triage: true,
            pull: true,
          },
        },
      ],
    }));
    expect(await listTeamRepos("core")).toEqual([
      { id: 1, fullName: "acme/a", permission: "maintain" },
      { id: 2, fullName: "acme/b", permission: "triage" },
    ]);
  });
});

describe("listTeamImmediateMembers", () => {
  it("batches teams per query and paginates per team", async () => {
    const fake = createFake((_url, init) => {
      const { variables } = JSON.parse(init.body as string) as {
        variables: Record<string, string | null>;
      };
      const data: Record<string, unknown> = {};
      for (const key of Object.keys(variables)) {
        if (!key.startsWith("s")) {
          continue;
        }
        const index = key.slice(1);
        const slug = variables[key];
        const cursor = variables[`c${index}`];
        if (slug === "big" && cursor === null) {
          data[`t${index}`] = {
            members: {
              edges: [edge(1, "a", "MAINTAINER")],
              pageInfo: { hasNextPage: true, endCursor: "CUR1" },
            },
          };
        } else if (slug === "big") {
          data[`t${index}`] = {
            members: {
              edges: [edge(2, "b", "MEMBER")],
              pageInfo: { hasNextPage: false, endCursor: null },
            },
          };
        } else if (slug === "missing") {
          data[`t${index}`] = null;
        } else {
          data[`t${index}`] = {
            members: {
              edges: [edge(3, "c", "MEMBER")],
              pageInfo: { hasNextPage: false, endCursor: null },
            },
          };
        }
      }
      return { body: { data: { organization: data } } };
    });

    const result = await listTeamImmediateMembers(["big", "small", "missing"]);

    expect(result.get("big")).toEqual([
      { userId: 1, login: "a", role: "maintainer" },
      { userId: 2, login: "b", role: "member" },
    ]);
    expect(result.get("small")).toEqual([
      { userId: 3, login: "c", role: "member" },
    ]);
    expect(result.get("missing")).toEqual([]);
    // First query carries all three teams, the second only the unfinished one.
    expect(fake.calls).toHaveLength(2);
    const second = fake.calls[1]?.body as { variables: Record<string, string> };
    expect(second.variables).toMatchObject({ s0: "big", c0: "CUR1" });
  });
});

describe("rate limiting", () => {
  it("waits and retries a short retry-after", async () => {
    let attempt = 0;
    const fake = createFake(() => {
      attempt++;
      return attempt === 1 ? limited({ "retry-after": "2" }) : { status: 204 };
    });
    expect(await removeOrgMember("alice")).toEqual({ alreadyDone: false });
    expect(fake.sleeps).toEqual([2000]);
    expect(fake.calls).toHaveLength(2);
  });

  it("uses x-ratelimit-reset when the quota is exhausted", async () => {
    let attempt = 0;
    const fake = createFake(
      () => {
        attempt++;
        return attempt === 1
          ? limited({
              "x-ratelimit-remaining": "0",
              "x-ratelimit-reset": "1005",
            })
          : { status: 204 };
      },
      () => 1_003_000,
    );
    await removeOrgMember("alice");
    expect(fake.sleeps).toEqual([2000]);
  });

  it("throws GithubRateLimitError when the wait is too long", async () => {
    const fake = createFake(() => limited({ "retry-after": "60" }));
    const error = await removeOrgMember("alice").catch(
      (error_: unknown) => error_,
    );
    expect(error).toBeInstanceOf(GithubRateLimitError);
    expect((error as GithubRateLimitError).retryAfterMs).toBe(60_000);
    expect(fake.sleeps).toEqual([]);
    expect(fake.calls).toHaveLength(1);
  });

  it("gives up after three attempts", async () => {
    const fake = createFake(() => limited({ "retry-after": "1" }));
    await expect(removeOrgMember("alice")).rejects.toBeInstanceOf(
      GithubRateLimitError,
    );
    expect(fake.calls).toHaveLength(3);
    expect(fake.sleeps).toEqual([1000, 1000]);
  });

  it("does not treat a plain 403 as a rate limit", async () => {
    const fake = createFake(() => ({
      status: 403,
      body: { message: "forbidden" },
    }));
    await expect(removeOrgMember("alice")).rejects.toMatchObject({
      status: 403,
    });
    expect(fake.calls).toHaveLength(1);
  });
});
