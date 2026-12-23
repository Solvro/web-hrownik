import { describe, expect, it } from "vitest";

import { GithubRateLimitError } from "@/lib/integrations/github-rate-limit";

import { createFakeGithub } from "../fixtures/fake-github";
import type { FakeResponse } from "../fixtures/fake-github";

const ok: FakeResponse = { body: [] };

async function get(octokit: ReturnType<typeof createFakeGithub>["octokit"]) {
  return octokit.request("GET /orgs/{org}/members", { org: "acme" });
}

function primary(headers: Record<string, string>): FakeResponse {
  return { status: 403, body: { message: "API rate limit exceeded" }, headers };
}

describe("rate limiting", () => {
  it("retries a short retry-after inline", async () => {
    let attempt = 0;
    const { octokit, calls } = createFakeGithub(() => {
      attempt++;
      return attempt === 1
        ? primary({ "retry-after": "2", "x-ratelimit-remaining": "0" })
        : ok;
    });
    await get(octokit);
    expect(calls).toHaveLength(2);
  });

  it("throws GithubRateLimitError for a long primary limit", async () => {
    const reset = String(Math.ceil(Date.now() / 1000) + 600);
    const { octokit, calls } = createFakeGithub(() =>
      primary({ "x-ratelimit-remaining": "0", "x-ratelimit-reset": reset }),
    );
    const error: unknown = await get(octokit).catch(
      (error_: unknown) => error_,
    );
    expect(error).toBeInstanceOf(GithubRateLimitError);
    expect((error as GithubRateLimitError).retryAfterMs).toBeGreaterThan(
      590_000,
    );
    expect((error as GithubRateLimitError).cause).toBeDefined();
    expect(calls).toHaveLength(1);
  });

  it("gives up after two inline retries", async () => {
    const reset = String(Math.ceil(Date.now() / 1000));
    const { octokit, calls } = createFakeGithub(() =>
      primary({ "x-ratelimit-remaining": "0", "x-ratelimit-reset": reset }),
    );
    await expect(get(octokit)).rejects.toBeInstanceOf(GithubRateLimitError);
    expect(calls).toHaveLength(3);
  });

  it("defers secondary limits without retry-after for about a minute", async () => {
    const { octokit, calls } = createFakeGithub(() => ({
      status: 403,
      body: { message: "You have exceeded a secondary rate limit." },
    }));
    const error: unknown = await get(octokit).catch(
      (error_: unknown) => error_,
    );
    expect(error).toBeInstanceOf(GithubRateLimitError);
    expect((error as GithubRateLimitError).retryAfterMs).toBe(60_000);
    expect(calls).toHaveLength(1);
  });

  it("retries a secondary limit with a short retry-after", async () => {
    let attempt = 0;
    const { octokit, calls } = createFakeGithub(() => {
      attempt++;
      return attempt === 1
        ? {
            status: 403,
            body: { message: "You have exceeded a secondary rate limit." },
            headers: { "retry-after": "1" },
          }
        : ok;
    });
    await get(octokit);
    expect(calls).toHaveLength(2);
  });

  it("covers GraphQL RATE_LIMITED responses", async () => {
    const reset = String(Math.ceil(Date.now() / 1000) + 600);
    const { octokit } = createFakeGithub(() => ({
      body: { errors: [{ type: "RATE_LIMITED", message: "limit" }] },
      headers: { "x-ratelimit-remaining": "0", "x-ratelimit-reset": reset },
    }));
    await expect(
      octokit.graphql("query { viewer { login } }"),
    ).rejects.toBeInstanceOf(GithubRateLimitError);
  });

  it("passes a plain 403 through untouched", async () => {
    const { octokit, calls } = createFakeGithub(() => ({
      status: 403,
      body: { message: "Resource not accessible by integration" },
    }));
    await expect(get(octokit)).rejects.toMatchObject({ status: 403 });
    expect(calls).toHaveLength(1);
  });
});
