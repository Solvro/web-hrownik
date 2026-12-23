import type { PushEvent } from "@octokit/webhooks-types";

import { db } from "@/db";
import { githubActivityEvent } from "@/db/schema/github";
import { isBotLogin } from "@/lib/integrations/github-activity";
import {
  findMemberIdByEmail,
  findMemberIdByGithubLogin,
  resolveCommitAuthor,
} from "@/lib/integrations/github-members";
import { isDefaultBranchPush } from "@/lib/integrations/github-push";
import { resolveRepo } from "@/lib/integrations/github-repositories";

export async function handlePushEvent(payload: PushEvent) {
  if (!isDefaultBranchPush(payload)) {
    return;
  }
  const repo = await resolveRepo(payload.repository);
  if (repo === null) {
    return;
  }

  const events = [];
  for (const commit of payload.commits) {
    const author = resolveCommitAuthor({
      username: commit.author.username,
      name: commit.author.name,
      email: commit.author.email,
    });
    if (isBotLogin(author.githubLogin ?? author.authorName ?? "")) {
      continue;
    }
    const memberId =
      (author.githubLogin === null
        ? null
        : await findMemberIdByGithubLogin(author.githubLogin)) ??
      (author.authorEmail === null
        ? null
        : await findMemberIdByEmail(author.authorEmail));
    events.push({
      projectRepositoryId: repo.id,
      projectId: repo.projectId,
      memberId,
      githubLogin: author.githubLogin,
      authorName: author.authorName,
      authorEmail: author.authorEmail,
      type: "commit" as const,
      externalId: commit.id,
      occurredAt: new Date(commit.timestamp),
      url: commit.url,
      title: commit.message.split("\n")[0] ?? commit.message,
    });
  }

  if (events.length > 0) {
    await db.insert(githubActivityEvent).values(events).onConflictDoNothing();
  }
}
