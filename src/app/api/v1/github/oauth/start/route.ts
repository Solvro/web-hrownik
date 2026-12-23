import { NextResponse } from "next/server";

import { env } from "@/env";
import { getCurrentMember } from "@/lib/current-member";
import {
  GITHUB_OAUTH_COOKIE,
  GITHUB_OAUTH_STATE_TTL_SECONDS,
  appUrl,
  buildAuthorizeUrl,
  createOAuthStateCookie,
  oauthStateKey,
} from "@/lib/github-oauth";

/** Starts "Połącz GitHub" for the logged-in member. */
export async function GET() {
  const current = await getCurrentMember();
  if (current === null) {
    return NextResponse.redirect(appUrl("/login"));
  }
  const { GITHUB_APP_CLIENT_ID: clientId, GITHUB_APP_CLIENT_SECRET: secret } =
    env;
  if (clientId === undefined || secret === undefined) {
    return NextResponse.redirect(appUrl(`/members/${current.id}?github=error`));
  }
  const { state, value } = createOAuthStateCookie(
    current.id,
    oauthStateKey(secret),
  );
  const response = NextResponse.redirect(buildAuthorizeUrl(clientId, state));
  response.cookies.set(GITHUB_OAUTH_COOKIE, value, {
    httpOnly: true,
    sameSite: "lax",
    secure: appUrl("/").protocol === "https:",
    path: "/api/v1/github/oauth",
    maxAge: GITHUB_OAUTH_STATE_TTL_SECONDS,
  });
  return response;
}
