import { and, asc, desc, eq, sql } from "drizzle-orm";

import { db } from "@/db";
import { githubActivityEvent } from "@/db/schema/github";
import { project } from "@/db/schema/projects";

export const MEMBER_ACTIVITY_PAGE_SIZE = 25;

/** One page of a member's activity, optionally narrowed to one project. */
export async function getMemberActivityPage(
  memberId: string,
  options: { projectId?: string; page?: number; pageSize?: number } = {},
) {
  const pageSize = options.pageSize ?? MEMBER_ACTIVITY_PAGE_SIZE;
  const where = and(
    eq(githubActivityEvent.memberId, memberId),
    options.projectId === undefined
      ? undefined
      : eq(githubActivityEvent.projectId, options.projectId),
  );

  const [{ total }] = await db
    .select({ total: sql<number>`count(*)::int` })
    .from(githubActivityEvent)
    .where(where);
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(Math.max(1, options.page ?? 1), pageCount);

  const events = await db.query.githubActivityEvent.findMany({
    where,
    orderBy: [
      desc(githubActivityEvent.occurredAt),
      desc(githubActivityEvent.id),
    ],
    limit: pageSize,
    offset: (page - 1) * pageSize,
    with: { project: true, projectRepository: true },
  });

  return { events, total, page, pageCount, pageSize };
}

/** Projects the member has any activity in, for the filter. */
export async function getMemberActivityProjects(memberId: string) {
  return db
    .selectDistinct({ id: project.id, name: project.name })
    .from(githubActivityEvent)
    .innerJoin(project, eq(githubActivityEvent.projectId, project.id))
    .where(eq(githubActivityEvent.memberId, memberId))
    .orderBy(asc(project.name));
}
