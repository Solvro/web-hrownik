import { throttling } from "@octokit/plugin-throttling";
import type { ThrottlingOptions } from "@octokit/plugin-throttling";
import { Octokit } from "@octokit/rest";

/** Longest wait we sit through inside a request instead of deferring to the caller. */
const MAX_INLINE_WAIT_SECONDS = 10;
const MAX_INLINE_RETRIES = 2;

export class GithubRateLimitError extends Error {
  readonly retryAfterMs: number;

  constructor(retryAfterMs: number, options?: { cause?: unknown }) {
    super(
      `GitHub rate limit hit, retry in ${String(retryAfterMs)} ms`,
      options,
    );
    this.name = "GithubRateLimitError";
    this.retryAfterMs = retryAfterMs;
  }
}

export const ThrottledOctokit = Octokit.plugin(throttling);

export type GithubOctokitOptions = ConstructorParameters<
  typeof ThrottledOctokit
>[0];

type ThrottleSettings = Extract<ThrottlingOptions, { onRateLimit: unknown }>;

export interface ThrottleTuning {
  /** Multiplier applied to retry-after seconds when sleeping; tests shrink it. */
  retryAfterBaseValue?: number;
  /** Wait (seconds) assumed for secondary limits that send no retry-after. */
  fallbackSecondaryRateRetryAfter?: number;
  /** Write/GraphQL pacing groups; tests replace them to avoid 1 s gaps. */
  write?: ThrottleSettings["write"];
  search?: ThrottleSettings["search"];
  notifications?: ThrottleSettings["notifications"];
}

/**
 * The plugin only decides whether to retry; when it declines, the original
 * error still propagates. We remember the wait per request so the outer hook
 * can turn that error into a GithubRateLimitError.
 */
const deferredWaits = new WeakMap<object, number>();

function shouldRetryInline(retryAfter: number, retryCount: number): boolean {
  return (
    retryAfter <= MAX_INLINE_WAIT_SECONDS && retryCount < MAX_INLINE_RETRIES
  );
}

function decide(
  retryAfter: number,
  requestOptions: object,
  _octokit: unknown,
  retryCount: number,
): boolean {
  if (shouldRetryInline(retryAfter, retryCount)) {
    return true;
  }
  deferredWaits.set(requestOptions, retryAfter * 1000);
  return false;
}

export function createGithubOctokit(
  options: GithubOctokitOptions,
  tuning: ThrottleTuning = {},
): Octokit {
  const octokit = new ThrottledOctokit({
    ...options,
    throttle: {
      onRateLimit: decide,
      onSecondaryRateLimit: decide,
      ...tuning,
    },
  });

  // Registered after the plugin's own wrapper, so it runs outside it.
  octokit.hook.wrap("request", async (request, requestOptions) => {
    try {
      return await request(requestOptions);
    } catch (error) {
      const waitMs = deferredWaits.get(requestOptions);
      if (waitMs === undefined) {
        throw error;
      }
      throw new GithubRateLimitError(waitMs, { cause: error });
    }
  });
  return octokit;
}
