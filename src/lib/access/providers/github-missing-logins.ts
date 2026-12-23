import { and, eq, isNull, sql } from "drizzle-orm";

import type { DatabaseExecutor } from "@/db";
import { accessTarget } from "@/db/schema/access";
import { normalizeGithubLogin } from "@/lib/integrations/github-members";

/**
 * Keeps the scan's `missingLogins` list current between scans: records the
 * result of a single login check (e.g. when a member is created).
 *
 * Only touches an organization target whose metadata already has the list.
 * Before the first full scan it must stay absent, because a single entry
 * would make every other login look checked and valid. One atomic UPDATE,
 * other metadata keys are left alone.
 */
export async function recordGithubLoginCheck(
  executor: DatabaseExecutor,
  login: string,
  exists: boolean,
): Promise<void> {
  const key = normalizeGithubLogin(login);
  if (key === "") {
    return;
  }
  const next = exists
    ? sql`(${accessTarget.metadata}->'missingLogins') - ${key}::text`
    : sql`(
        select coalesce(jsonb_agg(entry order by entry), '[]'::jsonb)
        from (
          select jsonb_array_elements_text(${accessTarget.metadata}->'missingLogins') as entry
          union
          select ${key}::text
        ) as entries
      )`;
  await executor
    .update(accessTarget)
    .set({
      metadata: sql`jsonb_set(${accessTarget.metadata}, '{missingLogins}', ${next})`,
    })
    .where(
      and(
        eq(accessTarget.provider, "github"),
        eq(accessTarget.kind, "github_org"),
        isNull(accessTarget.deletedAt),
        sql`jsonb_typeof(${accessTarget.metadata}->'missingLogins') = 'array'`,
      ),
    );
}
