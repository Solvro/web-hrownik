import { revalidatePath } from "next/cache";
import { NextResponse } from "next/server";

import { env } from "@/env";
import { selfLinkGithubAccount } from "@/lib/access/github-self-link";
import { getCurrentMember } from "@/lib/current-member";
import {
  GITHUB_OAUTH_COOKIE,
  appUrl,
  fetchGithubIdentity,
  oauthStateKey,
  verifyOAuthStateCookie,
} from "@/lib/github-oauth";

type Result = "linked" | "same" | "taken" | "swap" | "denied" | "error";

/**
 * Finishes "Połącz GitHub". Always ends on the member's profile with a
 * `?github=` result the page turns into a Polish toast; details never leak.
 */
export async function GET(request: Request) {
  const current = await getCurrentMember();
  if (current === null) {
    return NextResponse.redirect(appUrl("/login"));
  }
  const finish = (result: Result) => {
    const response = NextResponse.redirect(
      appUrl(`/members/${current.id}?github=${result}`),
    );
    response.cookies.delete({
      name: GITHUB_OAUTH_COOKIE,
      path: "/api/v1/github/oauth",
    });
    return response;
  };

  const { GITHUB_APP_CLIENT_ID: clientId, GITHUB_APP_CLIENT_SECRET: secret } =
    env;
  if (clientId === undefined || secret === undefined) {
    return finish("error");
  }
  const parameters = new URL(request.url).searchParams;
  const cookie = request.headers
    .get("cookie")
    ?.split(/;\s*/)
    .find((part) => part.startsWith(`${GITHUB_OAUTH_COOKIE}=`))
    ?.slice(GITHUB_OAUTH_COOKIE.length + 1);
  if (
    !verifyOAuthStateCookie(
      cookie,
      parameters.get("state"),
      current.id,
      oauthStateKey(secret),
    )
  ) {
    return finish("error");
  }
  if (parameters.get("error") !== null) {
    return finish(
      parameters.get("error") === "access_denied" ? "denied" : "error",
    );
  }
  const code = parameters.get("code");
  if (code === null) {
    return finish("error");
  }

  try {
    const identity = await fetchGithubIdentity(code, clientId, secret);
    const outcome = await selfLinkGithubAccount(current.id, identity);
    revalidatePath(`/members/${current.id}`);
    revalidatePath("/settings/github", "layout");
    return finish(outcome === "swap_requested" ? "swap" : outcome);
  } catch (error) {
    // Never log the code or tokens: only that it failed.
    console.error(
      "[github-oauth] linking failed:",
      error instanceof Error ? error.message : "unknown error",
    );
    return finish("error");
  }
}
