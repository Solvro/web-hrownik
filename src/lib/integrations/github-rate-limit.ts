import type { Octokit } from "@octokit/rest";

const MAX_ATTEMPTS = 3;
const MAX_INLINE_WAIT_MS = 10_000;

export class GithubRateLimitError extends Error {
  readonly retryAfterMs: number;

  constructor(retryAfterMs: number) {
    super(`GitHub rate limit hit, retry in ${String(retryAfterMs)} ms`);
    this.name = "GithubRateLimitError";
    this.retryAfterMs = retryAfterMs;
  }
}

export interface RateLimitOptions {
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  maxInlineWaitMs?: number;
  maxAttempts?: number;
}

function headerValue(
  headers: Record<string, unknown> | undefined,
  name: string,
): number | null {
  const raw = headers?.[name];
  if (typeof raw !== "string" && typeof raw !== "number") {
    return null;
  }
  const value = Number(raw);
  return Number.isFinite(value) ? value : null;
}

/** Milliseconds GitHub asks us to wait, or null when the error is not a rate limit. */
export function getRateLimitWaitMs(
  error: unknown,
  now: number = Date.now(),
): number | null {
  if (typeof error !== "object" || error === null || !("status" in error)) {
    return null;
  }
  if (error.status !== 403 && error.status !== 429) {
    return null;
  }
  const headers =
    "response" in error &&
    typeof error.response === "object" &&
    error.response !== null &&
    "headers" in error.response &&
    typeof error.response.headers === "object" &&
    error.response.headers !== null
      ? (error.response.headers as Record<string, unknown>)
      : undefined;

  const retryAfter = headerValue(headers, "retry-after");
  if (retryAfter !== null) {
    return Math.max(0, retryAfter * 1000);
  }
  const remaining = headerValue(headers, "x-ratelimit-remaining");
  const reset = headerValue(headers, "x-ratelimit-reset");
  if (remaining === 0 && reset !== null) {
    return Math.max(0, reset * 1000 - now);
  }
  return null;
}

/**
 * Waits inline for short rate-limit windows and retries; longer windows (or
 * exhausted attempts) surface as GithubRateLimitError so callers can defer.
 */
export function applyGithubRateLimit(
  octokit: Octokit,
  options: RateLimitOptions = {},
) {
  const sleep =
    options.sleep ??
    (async (ms: number) => {
      await new Promise<void>((resolve) => setTimeout(resolve, ms));
    });
  const now = options.now ?? (() => Date.now());
  const maxInlineWaitMs = options.maxInlineWaitMs ?? MAX_INLINE_WAIT_MS;
  const maxAttempts = options.maxAttempts ?? MAX_ATTEMPTS;

  octokit.hook.wrap("request", async (request, requestOptions) => {
    for (let attempt = 1; ; attempt++) {
      try {
        return await request(requestOptions);
      } catch (error) {
        const waitMs = getRateLimitWaitMs(error, now());
        if (waitMs === null) {
          throw error;
        }
        if (waitMs > maxInlineWaitMs || attempt >= maxAttempts) {
          throw new GithubRateLimitError(waitMs);
        }
        await sleep(waitMs);
      }
    }
  });
}
