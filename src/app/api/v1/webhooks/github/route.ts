import type {
  IssuesEvent,
  PullRequestEvent,
  PushEvent,
} from "@octokit/webhooks-types";
import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import crypto from "node:crypto";

import { db } from "@/db";
import { githubActivityEvent, projectRepository } from "@/db/schema/github";
import { env } from "@/env";
import { isBotLogin } from "@/lib/integrations/github-activity";
import {
  findMemberIdByEmail,
  findMemberIdByGithubLogin,
  resolveCommitAuthor,
} from "@/lib/integrations/github-members";
import { isDefaultBranchPush } from "@/lib/integrations/github-push";

function verifySignature(
  rawBody: string,
  signatureHeader: string | null,
  secret: string,
): boolean {
  if (signatureHeader === null) {
    return false;
  }
  const expected = `sha256=${crypto.createHmac("sha256", secret).update(rawBody).digest("hex")}`;
  const expectedBuffer = Buffer.from(expected);
  const actualBuffer = Buffer.from(signatureHeader);
  return (
    expectedBuffer.length === actualBuffer.length &&
    crypto.timingSafeEqual(expectedBuffer, actualBuffer)
  );
}

async function resolveRepo(fullName: string) {
  return db.query.projectRepository.findFirst({
    where: eq(projectRepository.githubRepoFullName, fullName),
  });
}

async function handlePush(payload: PushEvent) {
  if (!isDefaultBranchPush(payload)) {
    return;
  }
  const repo = await resolveRepo(payload.repository.full_name);
  if (repo === undefined) {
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

async function handlePullRequest(payload: PullRequestEvent) {
  if (payload.action !== "opened") {
    return;
  }
  const repo = await resolveRepo(payload.repository.full_name);
  if (repo === undefined) {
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

async function handleIssue(payload: IssuesEvent) {
  if (payload.action !== "opened") {
    return;
  }
  const repo = await resolveRepo(payload.repository.full_name);
  if (repo === undefined) {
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

export async function POST(request: Request) {
  if (env.GITHUB_WEBHOOK_SECRET === undefined) {
    return NextResponse.json(
      { error: "GITHUB_WEBHOOK_SECRET is not configured on the server." },
      { status: 501 },
    );
  }

  const rawBody = await request.text();
  const signature = request.headers.get("x-hub-signature-256");
  if (!verifySignature(rawBody, signature, env.GITHUB_WEBHOOK_SECRET)) {
    return NextResponse.json({ error: "Invalid signature" }, { status: 401 });
  }

  const event = request.headers.get("x-github-event") ?? "";
  const payload: unknown = JSON.parse(rawBody);

  switch (event) {
    case "push": {
      await handlePush(payload as PushEvent);
      break;
    }
    case "pull_request": {
      await handlePullRequest(payload as PullRequestEvent);
      break;
    }
    case "issues": {
      await handleIssue(payload as IssuesEvent);
      break;
    }
    default: {
      break;
    }
  }

  return NextResponse.json({ ok: true });
}
