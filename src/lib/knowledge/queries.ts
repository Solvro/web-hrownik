import {
  and,
  asc,
  desc,
  eq,
  exists,
  inArray,
  isNotNull,
  or,
  sql,
} from "drizzle-orm";
import type { AnyColumn, SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

import { db } from "@/db";
import {
  knowledgeArticle,
  knowledgeArticleTag,
  knowledgeTag,
} from "@/db/schema/knowledge";
import { member } from "@/db/schema/members";
import { project } from "@/db/schema/projects";
import type { Actor } from "@/lib/actor";
import { canWriteAllKnowledge, visibleArticles } from "@/lib/knowledge/access";

// Polish letters without their accents, in SQL so that no database extension
// is needed. Capitals are listed because lower() skips them in some locales.
const ACCENTED = "ąćęłńóśźżĄĆĘŁŃÓŚŹŻ";
const PLAIN = "acelnoszzacelnoszz";

function folded(value: AnyColumn | string): SQL {
  return sql`translate(lower(${value}), ${ACCENTED}, ${PLAIN})`;
}

/** Every word has to appear in the title or in the content. */
function matches(query: string): SQL | undefined {
  const words = query.normalize("NFC").trim().split(/\s+/).slice(0, 10);
  return and(
    ...words
      .filter((word) => word !== "")
      .map((word) => {
        const pattern = folded(
          `%${word.replaceAll(/[\\%_]/g, String.raw`\$&`)}%`,
        );
        return or(
          sql`${folded(knowledgeArticle.title)} LIKE ${pattern}`,
          sql`${folded(knowledgeArticle.content)} LIKE ${pattern}`,
        );
      }),
  );
}

const summaryColumns = {
  id: knowledgeArticle.id,
  slug: knowledgeArticle.slug,
  title: knowledgeArticle.title,
  visibility: knowledgeArticle.visibility,
  updatedAt: knowledgeArticle.updatedAt,
  projectName: project.name,
};

async function tagsOf(articleIds: string[]) {
  const byArticle = new Map<string, { slug: string; name: string }[]>();
  if (articleIds.length === 0) {
    return byArticle;
  }
  const rows = await db
    .select({
      articleId: knowledgeArticleTag.articleId,
      slug: knowledgeTag.slug,
      name: knowledgeTag.name,
    })
    .from(knowledgeArticleTag)
    .innerJoin(knowledgeTag, eq(knowledgeArticleTag.tagId, knowledgeTag.id))
    .where(inArray(knowledgeArticleTag.articleId, articleIds))
    .orderBy(asc(knowledgeTag.name));
  for (const { articleId, ...tag } of rows) {
    byArticle.set(articleId, [...(byArticle.get(articleId) ?? []), tag]);
  }
  return byArticle;
}

export interface ArticleFilters {
  query?: string;
  tag?: string;
  projectId?: string;
  sort?: "updated" | "title";
  page?: number;
  pageSize: number;
}

export async function listArticles(actor: Actor, filters: ArticleFilters) {
  const where = and(
    visibleArticles(actor),
    matches(filters.query ?? ""),
    filters.projectId === undefined
      ? undefined
      : eq(knowledgeArticle.projectId, filters.projectId),
    filters.tag === undefined
      ? undefined
      : exists(
          db
            .select({ one: sql`1` })
            .from(knowledgeArticleTag)
            .innerJoin(
              knowledgeTag,
              eq(knowledgeArticleTag.tagId, knowledgeTag.id),
            )
            .where(
              and(
                eq(knowledgeArticleTag.articleId, knowledgeArticle.id),
                eq(knowledgeTag.slug, filters.tag),
              ),
            ),
        ),
  );
  const total = await db.$count(knowledgeArticle, where);
  const pageCount = Math.max(1, Math.ceil(total / filters.pageSize));
  const page = Math.min(Math.max(1, filters.page ?? 1), pageCount);
  const rows = await db
    .select(summaryColumns)
    .from(knowledgeArticle)
    .leftJoin(project, eq(knowledgeArticle.projectId, project.id))
    .where(where)
    .orderBy(
      filters.sort === "title"
        ? asc(folded(knowledgeArticle.title))
        : desc(knowledgeArticle.updatedAt),
      asc(knowledgeArticle.id),
    )
    .limit(filters.pageSize)
    .offset((page - 1) * filters.pageSize);
  const tags = await tagsOf(rows.map((row) => row.id));
  return {
    articles: rows.map((row) => ({ ...row, tags: tags.get(row.id) ?? [] })),
    total,
    page,
    pageCount,
  };
}

/** Tags of the articles the actor can read, for filters and suggestions. */
export async function listTags(actor: Actor) {
  return db
    .selectDistinct({ slug: knowledgeTag.slug, name: knowledgeTag.name })
    .from(knowledgeTag)
    .innerJoin(
      knowledgeArticleTag,
      eq(knowledgeArticleTag.tagId, knowledgeTag.id),
    )
    .innerJoin(
      knowledgeArticle,
      eq(knowledgeArticleTag.articleId, knowledgeArticle.id),
    )
    .where(visibleArticles(actor))
    .orderBy(asc(knowledgeTag.name));
}

/** Projects that have at least one article the actor can read. */
export async function listArticleProjects(actor: Actor) {
  return db
    .selectDistinct({ id: project.id, name: project.name })
    .from(knowledgeArticle)
    .innerJoin(project, eq(knowledgeArticle.projectId, project.id))
    .where(visibleArticles(actor))
    .orderBy(asc(project.name));
}

export async function listProjectArticles(actor: Actor, projectId: string) {
  return db
    .select(summaryColumns)
    .from(knowledgeArticle)
    .leftJoin(project, eq(knowledgeArticle.projectId, project.id))
    .where(
      and(eq(knowledgeArticle.projectId, projectId), visibleArticles(actor)),
    )
    .orderBy(desc(knowledgeArticle.updatedAt));
}

export async function getArticle(actor: Actor, slug: string) {
  const author = alias(member, "author");
  const editor = alias(member, "editor");
  const rows = await db
    .select({
      article: knowledgeArticle,
      project: { name: project.name, slug: project.slug },
      authorName: author.fullName,
      editorName: editor.fullName,
    })
    .from(knowledgeArticle)
    .leftJoin(project, eq(knowledgeArticle.projectId, project.id))
    .leftJoin(author, eq(knowledgeArticle.authorMemberId, author.id))
    .leftJoin(editor, eq(knowledgeArticle.lastEditorMemberId, editor.id))
    .where(and(eq(knowledgeArticle.slug, slug), visibleArticles(actor)));
  const row = rows.at(0);
  if (row === undefined) {
    return null;
  }
  const tags = await tagsOf([row.article.id]);
  return {
    ...row.article,
    project: row.project,
    authorName: row.authorName,
    editorName: row.editorName,
    tags: tags.get(row.article.id) ?? [],
  };
}

/** Projects the actor may pin an article to. */
export async function listPinnableProjects(actor: Actor) {
  return db
    .select({ id: project.id, name: project.name })
    .from(project)
    .where(
      canWriteAllKnowledge(actor)
        ? isNotNull(project.id)
        : inArray(project.id, actor.permissions.leadProjectIds),
    )
    .orderBy(asc(project.name));
}
