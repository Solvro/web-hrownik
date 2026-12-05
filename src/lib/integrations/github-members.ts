import type { AnyColumn } from "drizzle-orm";
import { asc, eq, sql } from "drizzle-orm";

import type { DatabaseExecutor } from "@/db";
import { db } from "@/db";
import { member, memberEmail } from "@/db/schema/members";

/** GitHub logins are case-insensitive, so compare them normalised. */
export function normalizeGithubLogin(login: string): string {
  return login.trim().toLowerCase();
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

const NOREPLY_EMAIL =
  /^(?:\d+\+)?([a-z0-9][a-z0-9-]{0,38}(?:\[bot\])?)@users\.noreply\.github\.com$/i;

/**
 * GitHub noreply addresses (`12345+login@users.noreply.github.com` or
 * `login@users.noreply.github.com`) embed a real GitHub login.
 */
export function loginFromNoreplyEmail(email: string): string | null {
  const match = NOREPLY_EMAIL.exec(email.trim());
  return match === null ? null : match[1];
}

export interface ResolvedCommitAuthor {
  githubLogin: string | null;
  authorName: string | null;
  authorEmail: string | null;
  emailKey: string | null;
}

/** Real GitHub login (if any) plus the raw git identity of a commit author. */
export function resolveCommitAuthor({
  username,
  name,
  email,
}: {
  username?: string | null;
  name?: string | null;
  email?: string | null;
}): ResolvedCommitAuthor {
  const authorEmail = email ?? null;
  const emailKey = authorEmail === null ? "" : normalizeEmail(authorEmail);
  return {
    githubLogin:
      username ??
      (authorEmail === null ? null : loginFromNoreplyEmail(authorEmail)),
    authorName: name ?? null,
    authorEmail,
    emailKey: emailKey === "" ? null : emailKey,
  };
}

/** SQL condition matching a column against a login, ignoring case. */
export function githubLoginEquals(column: AnyColumn, login: string) {
  return sql`lower(trim(${column})) = ${normalizeGithubLogin(login)}`;
}

export async function findMemberIdByGithubLogin(
  login: string,
  executor: DatabaseExecutor = db,
): Promise<string | null> {
  const normalized = normalizeGithubLogin(login);
  if (normalized === "") {
    return null;
  }
  const rows = await executor
    .select({ id: member.id })
    .from(member)
    .where(githubLoginEquals(member.githubUsername, normalized))
    .orderBy(asc(member.createdAt), asc(member.id))
    .limit(1);
  return rows.length > 0 ? rows[0].id : null;
}

export async function findMemberIdByEmail(
  email: string,
  executor: DatabaseExecutor = db,
): Promise<string | null> {
  const normalized = normalizeEmail(email);
  if (normalized === "") {
    return null;
  }
  const rows = await executor
    .select({ id: member.id })
    .from(memberEmail)
    .innerJoin(member, eq(memberEmail.memberId, member.id))
    .where(sql`lower(trim(${memberEmail.email})) = ${normalized}`)
    .orderBy(asc(member.createdAt), asc(member.id))
    .limit(1);
  return rows.length > 0 ? rows[0].id : null;
}
