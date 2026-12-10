import type { PullRequestEvent } from "@octokit/webhooks-types";

import { db } from "@/db";
import { githubActivityEvent } from "@/db/schema/github";
import { isBotLogin } from "@/lib/integrations/github-activity";
import { findMemberIdByGithubLogin } from "@/lib/integrations/github-members";
import { resolveRepo } from "@/lib/integrations/github-repositories";

export async function handlePullRequestEvent(payload: PullRequestEvent) {
  if (payload.action !== "opened") {
    return;
  }
  const repo = await resolveRepo(payload.repository);
  if (repo === null) {
    return;
  }

  const login = payload.pull_request.user.login;
  if (isBotLogin(login)) {
    return;
  }

  await db
    .insert(githubActivityEvent)
    .values({
      projectRepositoryId: repo.id,
      projectId: repo.projectId,
      memberId: await findMemberIdByGithubLogin(login),
      githubLogin: login,
      authorName: null,
      authorEmail: null,
      type: "pull_request",
      externalId: String(payload.pull_request.number),
      occurredAt: new Date(payload.pull_request.created_at),
      url: payload.pull_request.html_url,
      title: payload.pull_request.title,
    })
    .onConflictDoNothing();
}
