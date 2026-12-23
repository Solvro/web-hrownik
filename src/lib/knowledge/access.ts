import { and, eq, exists, inArray, isNull, or, sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";

import { db } from "@/db";
import { knowledgeArticle } from "@/db/schema/knowledge";
import { team, teamMember } from "@/db/schema/projects";
import { roleAssignment } from "@/db/schema/roles";
import type { Actor } from "@/lib/actor";
import { can } from "@/lib/permissions";
import { KNOWLEDGE_VISIBILITIES } from "@/lib/schemas/knowledge";
import type { KnowledgeVisibility } from "@/lib/schemas/knowledge";

export function canWriteAllKnowledge(actor: Actor): boolean {
  return can(actor.permissions, "knowledge", "write");
}

/**
 * The only rule for who reads which article. Every read of articles (list,
 * search, article page, tags, project page, metadata, writes) filters by it,
 * so a hidden article looks exactly like a missing one. `undefined` means no
 * restriction.
 */
export function visibleArticles(actor: Actor): SQL | undefined {
  if (canWriteAllKnowledge(actor)) {
    return undefined;
  }
  const { memberId, leadProjectIds } = actor.permissions;
  const leads = leadProjectIds.length > 0;
  return or(
    eq(knowledgeArticle.visibility, "all_members"),
    leads ? eq(knowledgeArticle.visibility, "project_leads") : undefined,
    and(
      eq(knowledgeArticle.visibility, "project"),
      or(
        leads ? inArray(knowledgeArticle.projectId, leadProjectIds) : undefined,
        exists(
          db
            .select({ one: sql`1` })
            .from(teamMember)
            .innerJoin(team, eq(teamMember.teamId, team.id))
            .where(
              and(
                eq(team.projectId, knowledgeArticle.projectId),
                eq(teamMember.memberId, memberId),
                isNull(teamMember.leftAt),
              ),
            ),
        ),
        exists(
          db
            .select({ one: sql`1` })
            .from(roleAssignment)
            .where(
              and(
                eq(roleAssignment.projectId, knowledgeArticle.projectId),
                eq(roleAssignment.memberId, memberId),
                isNull(roleAssignment.endedAt),
              ),
            ),
        ),
      ),
    ),
  );
}

/**
 * Whether the actor may create, edit or delete an article placed like this:
 * the board any, a project's leaders those of their project that they can read.
 */
export function canManageArticle(
  actor: Actor,
  article: { projectId: string | null; visibility: KnowledgeVisibility },
): boolean {
  return (
    canWriteAllKnowledge(actor) ||
    (article.projectId !== null &&
      actor.permissions.leadProjectIds.includes(article.projectId) &&
      article.visibility !== "board")
  );
}

export function canCreateArticles(actor: Actor): boolean {
  return (
    canWriteAllKnowledge(actor) || actor.permissions.leadProjectIds.length > 0
  );
}

export function assignableVisibilities(actor: Actor): KnowledgeVisibility[] {
  return KNOWLEDGE_VISIBILITIES.filter(
    (visibility) => canWriteAllKnowledge(actor) || visibility !== "board",
  );
}
