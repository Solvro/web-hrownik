import type { Octokit } from "@octokit/rest";

import { createGithubOctokit } from "@/lib/integrations/github-rate-limit";
import type { ThrottleTuning } from "@/lib/integrations/github-rate-limit";

export interface FakeResponse {
  status?: number;
  body?: unknown;
  headers?: Record<string, string>;
}

export type FakeHandler = (
  url: URL,
  init: RequestInit,
  body: unknown,
) => FakeResponse | Promise<FakeResponse>;

export interface FakeCall {
  method: string;
  url: URL;
  body: unknown;
}

export interface FakeGithub {
  octokit: Octokit;
  calls: FakeCall[];
}

// Structural stand-in for a Bottleneck group that never delays.
const immediateGroup = {
  key: () => ({
    schedule: async (_options: unknown, task: () => unknown) => {
      await Promise.resolve();
      return task();
    },
  }),
} as unknown as NonNullable<ThrottleTuning["write"]>;

/** A real throttled Octokit whose transport is an in-memory handler. */
export function createFakeGithub(
  handler: FakeHandler,
  tuning: ThrottleTuning = {},
): FakeGithub {
  const calls: FakeCall[] = [];
  const fakeFetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    await Promise.resolve();
    const url = new URL(input instanceof Request ? input.url : String(input));
    const requestInit = init ?? {};
    const body =
      typeof requestInit.body === "string"
        ? (JSON.parse(requestInit.body) as unknown)
        : undefined;
    calls.push({ method: requestInit.method ?? "GET", url, body });
    const {
      status = 200,
      body: responseBody,
      headers = {},
    } = await handler(url, requestInit, body);
    return new Response(
      status === 204 ? null : JSON.stringify(responseBody ?? {}),
      {
        status,
        headers: { "content-type": "application/json", ...headers },
      },
    );
  };
  const octokit = createGithubOctokit(
    { request: { fetch: fakeFetch } },
    {
      retryAfterBaseValue: 1,
      write: immediateGroup,
      search: immediateGroup,
      notifications: immediateGroup,
      ...tuning,
    },
  );
  return { octokit, calls };
}
