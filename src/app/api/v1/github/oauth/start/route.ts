import { NextResponse } from "next/server";

import { env } from "@/env";
import { getCurrentMember } from "@/lib/current-member";
import {
  GITHUB_OAUTH_COOKIE,
  GITHUB_OAUTH_STATE_TTL_SECONDS,
  buildAuthorizeUrl,
  createOAuthStateCookie,
  isGithubOAuthConfigured,
} from "@/lib/github-oauth";

/** Starts "Połącz GitHub" for the logged-in member. */
export async function GET(request: Request) {
  const current = await getCurrentMember();
  if (current === null) {
    return NextResponse.redirect(new URL("/login", request.url));
  }
  if (
    !isGithubOAuthConfigured() ||
    env.GITHUB_APP_CLIENT_ID === undefined ||
    env.GITHUB_APP_CLIENT_SECRET === undefined
  ) {
    return NextResponse.redirect(
      new URL(`/members/${current.id}?github=error`, request.url),
    );
  }
  const { state, value } = createOAuthStateCookie(
    current.id,
    env.GITHUB_APP_CLIENT_SECRET,
  );
  const response = NextResponse.redirect(
    buildAuthorizeUrl(env.GITHUB_APP_CLIENT_ID, state),
  );
  response.cookies.set(GITHUB_OAUTH_COOKIE, value, {
    httpOnly: true,
    sameSite: "lax",
    secure: request.url.startsWith("https:"),
    path: "/api/v1/github/oauth",
    maxAge: GITHUB_OAUTH_STATE_TTL_SECONDS,
  });
  return response;
}
