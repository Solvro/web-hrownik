import crypto from "node:crypto";

import { env } from "@/env";

const AUTHORIZE_URL = "https://github.com/login/oauth/authorize";
const TOKEN_URL = "https://github.com/login/oauth/access_token";
const USER_URL = "https://api.github.com/user";

export const GITHUB_OAUTH_COOKIE = "hrownik_github_oauth";
export const GITHUB_OAUTH_STATE_TTL_SECONDS = 10 * 60;

export function isGithubOAuthConfigured(): boolean {
  return (
    env.GITHUB_APP_CLIENT_ID !== undefined &&
    env.GITHUB_APP_CLIENT_SECRET !== undefined
  );
}

export function githubOAuthCallbackUrl(): string {
  return new URL("/api/v1/github/oauth/callback", env.NEXT_PUBLIC_APP_URL).href;
}

/**
 * Key for the state cookie: the app's auth secret, domain-separated from
 * better-auth's own use of it. Falls back to the GitHub App client secret
 * only when BETTER_AUTH_SECRET is unset (better-auth then runs on its
 * built-in default, which must not sign anything of ours).
 */
export function oauthStateKey(clientSecret: string): string {
  return `github-oauth-state.v1.${env.BETTER_AUTH_SECRET ?? clientSecret}`;
}

export function appUrl(path: string): URL {
  return new URL(path, env.NEXT_PUBLIC_APP_URL);
}

function sign(payload: string, secret: string): string {
  return crypto
    .createHmac("sha256", secret)
    .update(payload)
    .digest("base64url");
}

/**
 * Cookie value `<state>.<memberId>.<expiresAt>.<signature>`: binds the random
 * `state` sent to GitHub to the member who started the flow. Signed with the
 * app's client secret, so no extra secret is needed.
 */
export function createOAuthStateCookie(
  memberId: string,
  secret: string,
  now = Date.now(),
): { state: string; value: string } {
  const state = crypto.randomBytes(24).toString("base64url");
  const expiresAt = now + GITHUB_OAUTH_STATE_TTL_SECONDS * 1000;
  const payload = `${state}.${memberId}.${expiresAt}`;
  return { state, value: `${payload}.${sign(payload, secret)}` };
}

/** True only for a genuine, unexpired cookie for this member whose state matches the returned one. */
export function verifyOAuthStateCookie(
  cookieValue: string | undefined,
  returnedState: string | null,
  memberId: string,
  secret: string,
  now = Date.now(),
): boolean {
  if (cookieValue === undefined || returnedState === null) {
    return false;
  }
  const parts = cookieValue.split(".");
  if (parts.length !== 4) {
    return false;
  }
  const [state, cookieMemberId, expiresAt, signature] = parts;
  const expected = sign(`${state}.${cookieMemberId}.${expiresAt}`, secret);
  const a = Buffer.from(signature);
  const b = Buffer.from(expected);
  return (
    a.length === b.length &&
    crypto.timingSafeEqual(a, b) &&
    cookieMemberId === memberId &&
    Number(expiresAt) > now &&
    state === returnedState
  );
}

export function buildAuthorizeUrl(clientId: string, state: string): string {
  const url = new URL(AUTHORIZE_URL);
  url.searchParams.set("client_id", clientId);
  url.searchParams.set("redirect_uri", githubOAuthCallbackUrl());
  url.searchParams.set("state", state);
  // GitHub Apps user tokens carry no scopes: identity only.
  return url.href;
}

export interface GithubOAuthIdentity {
  externalId: string;
  handle: string;
  displayName: string | null;
  avatarUrl: string;
}

/**
 * Exchanges the one-time code, reads who the user is and drops the token:
 * it never leaves this function, is not stored and is never logged.
 */
export async function fetchGithubIdentity(
  code: string,
  clientId: string,
  clientSecret: string,
): Promise<GithubOAuthIdentity> {
  const tokenResponse = await fetch(TOKEN_URL, {
    method: "POST",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      client_id: clientId,
      client_secret: clientSecret,
      code,
      redirect_uri: githubOAuthCallbackUrl(),
    }),
  });
  if (!tokenResponse.ok) {
    throw new Error("GitHub token exchange failed");
  }
  const tokenBody = (await tokenResponse.json()) as {
    access_token?: unknown;
  };
  if (typeof tokenBody.access_token !== "string") {
    throw new TypeError("GitHub token exchange was rejected");
  }
  const userResponse = await fetch(USER_URL, {
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${tokenBody.access_token}`,
      "X-GitHub-Api-Version": "2022-11-28",
    },
  });
  if (!userResponse.ok) {
    throw new Error("GitHub user lookup failed");
  }
  const user = (await userResponse.json()) as {
    id?: unknown;
    login?: unknown;
    name?: unknown;
    avatar_url?: unknown;
  };
  if (typeof user.id !== "number" || typeof user.login !== "string") {
    throw new TypeError("GitHub returned an unexpected user");
  }
  return {
    externalId: String(user.id),
    handle: user.login,
    displayName: typeof user.name === "string" ? user.name : null,
    avatarUrl: typeof user.avatar_url === "string" ? user.avatar_url : "",
  };
}
