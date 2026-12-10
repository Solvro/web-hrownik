import type { IssuesEvent } from "@octokit/webhooks-types";

import { db } from "@/db";
import { githubActivityEvent } from "@/db/schema/github";
import { isBotLogin } from "@/lib/integrations/github-activity";
import { findMemberIdByGithubLogin } from "@/lib/integrations/github-members";
import { resolveRepo } from "@/lib/integrations/github-repositories";

export async function handleIssuesEvent(payload: IssuesEvent) {
  if (payload.action !== "opened") {
    return;
  }
  const repo = await resolveRepo(payload.repository);
  if (repo === null) {
    return;
  }

  const login = payload.issue.user.login;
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
      type: "issue",
      externalId: String(payload.issue.number),
      occurredAt: new Date(payload.issue.created_at),
      url: payload.issue.html_url,
      title: payload.issue.title,
    })
    .onConflictDoNothing();
}
