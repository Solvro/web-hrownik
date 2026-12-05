import type { AnyColumn } from "drizzle-orm";
import { asc, sql } from "drizzle-orm";

import type { DatabaseExecutor } from "@/db";
import { db } from "@/db";
import { member } from "@/db/schema/members";

/** GitHub logins are case-insensitive, so compare them normalised. */
export function normalizeGithubLogin(login: string): string {
  return login.trim().toLowerCase();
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
