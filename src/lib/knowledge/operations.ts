import { and, eq, inArray, notExists, sql } from "drizzle-orm";

import { db } from "@/db";
import type { Transaction } from "@/db";
import {
  knowledgeArticle,
  knowledgeArticleTag,
  knowledgeTag,
} from "@/db/schema/knowledge";
import { project } from "@/db/schema/projects";
import type { Actor } from "@/lib/actor";
import {
  canCreateArticles,
  canManageArticle,
  visibleArticles,
} from "@/lib/knowledge/access";
import { articleSlugBase, tagSlug } from "@/lib/knowledge/text";
import { OperationError } from "@/lib/operation-error";
import { STALE_FORM_MESSAGE } from "@/lib/roles/messages";
import { knowledgeArticleSchema, splitTags } from "@/lib/schemas/knowledge";
import type { KnowledgeArticleValues } from "@/lib/schemas/knowledge";

const NOT_FOUND_MESSAGE = "Nie znaleziono artykułu.";
const FORBIDDEN_MESSAGE =
  "Możesz tworzyć i zmieniać tylko artykuły projektów, które prowadzisz.";

/** Without it, removing unused tags could race a save that is reusing one. */
async function lockTags(tx: Transaction): Promise<void> {
  await tx.execute(
    sql`SELECT pg_advisory_xact_lock(hashtext('knowledge_tag'))`,
  );
}

async function deleteUnusedTags(tx: Transaction): Promise<void> {
  await tx.delete(knowledgeTag).where(
    notExists(
      tx
        .select({ one: sql`1` })
        .from(knowledgeArticleTag)
        .where(eq(knowledgeArticleTag.tagId, knowledgeTag.id)),
    ),
  );
}

async function saveTags(
  tx: Transaction,
  articleId: string,
  value: string,
): Promise<void> {
  const nameBySlug = new Map<string, string>();
  for (const name of splitTags(value.normalize("NFC"))) {
    const slug = tagSlug(name);
    if (slug !== "" && !nameBySlug.has(slug)) {
      nameBySlug.set(slug, name);
    }
  }
  await tx
    .delete(knowledgeArticleTag)
    .where(eq(knowledgeArticleTag.articleId, articleId));
  if (nameBySlug.size > 0) {
    await tx
      .insert(knowledgeTag)
      .values([...nameBySlug].map(([slug, name]) => ({ slug, name })))
      .onConflictDoNothing({ target: knowledgeTag.slug });
    const tags = await tx
      .select({ id: knowledgeTag.id })
      .from(knowledgeTag)
      .where(inArray(knowledgeTag.slug, [...nameBySlug.keys()]));
    await tx
      .insert(knowledgeArticleTag)
      .values(tags.map(({ id }) => ({ articleId, tagId: id })));
  }
  await deleteUnusedTags(tx);
}

/** The columns a save writes, once the actor may put an article there. */
async function articleFields(
  tx: Transaction,
  actor: Actor,
  values: KnowledgeArticleValues,
) {
  const projectId = values.projectId === "" ? null : values.projectId;
  if (!canManageArticle(actor, { projectId, visibility: values.visibility })) {
    throw new OperationError("forbidden", FORBIDDEN_MESSAGE);
  }
  if (projectId !== null) {
    const found = await tx
      .select({ id: project.id })
      .from(project)
      .where(eq(project.id, projectId));
    if (found.length === 0) {
      throw new OperationError("not_found", "Nie znaleziono projektu.");
    }
  }
  return {
    title: values.title.normalize("NFC"),
    content: values.content.normalize("NFC"),
    visibility: values.visibility,
    projectId,
  };
}

/**
 * The end of every address is random: numbering equal titles would tell the
 * author that a hidden article with theirs exists.
 */
function randomSuffix(): string {
  return crypto.randomUUID().slice(0, 6);
}

export async function createArticle(
  actor: Actor,
  input: KnowledgeArticleValues,
  makeSuffix: () => string = randomSuffix,
): Promise<{ id: string; slug: string }> {
  if (!canCreateArticles(actor)) {
    throw new OperationError("forbidden", FORBIDDEN_MESSAGE);
  }
  const values = knowledgeArticleSchema.parse(input);
  return db.transaction(async (tx) => {
    await lockTags(tx);
    const fields = await articleFields(tx, actor, values);
    const base = articleSlugBase(fields.title);
    const now = new Date();
    for (let attempt = 0; attempt < 5; attempt++) {
      const inserted = await tx
        .insert(knowledgeArticle)
        .values({
          ...fields,
          slug: `${base}-${makeSuffix()}`,
          authorMemberId: actor.permissions.memberId,
          lastEditorMemberId: actor.permissions.memberId,
          createdAt: now,
          updatedAt: now,
        })
        .onConflictDoNothing({ target: knowledgeArticle.slug })
        .returning({ id: knowledgeArticle.id, slug: knowledgeArticle.slug });
      const created = inserted.at(0);
      if (created !== undefined) {
        await saveTags(tx, created.id, values.tags);
        return created;
      }
    }
    throw new OperationError(
      "conflict",
      "Nie udało się utworzyć adresu artykułu. Spróbuj ponownie.",
    );
  });
}

/** Locks the article; one the actor can't read is reported as missing. */
async function requireManageableArticle(
  tx: Transaction,
  actor: Actor,
  articleId: string,
) {
  const locked = await tx
    .select()
    .from(knowledgeArticle)
    .where(and(eq(knowledgeArticle.id, articleId), visibleArticles(actor)))
    .for("update");
  const existing = locked.at(0);
  if (existing === undefined) {
    throw new OperationError("not_found", NOT_FOUND_MESSAGE);
  }
  if (!canManageArticle(actor, existing)) {
    throw new OperationError("forbidden", FORBIDDEN_MESSAGE);
  }
  return existing;
}

export async function updateArticle(
  actor: Actor,
  articleId: string,
  input: KnowledgeArticleValues,
): Promise<{ slug: string }> {
  const values = knowledgeArticleSchema.parse(input);
  return db.transaction(async (tx) => {
    await lockTags(tx);
    const existing = await requireManageableArticle(tx, actor, articleId);
    if (values.loadedUpdatedAt !== existing.updatedAt.toISOString()) {
      throw new OperationError("conflict", STALE_FORM_MESSAGE);
    }
    await tx
      .update(knowledgeArticle)
      .set({
        ...(await articleFields(tx, actor, values)),
        lastEditorMemberId: actor.permissions.memberId,
        updatedAt: new Date(),
      })
      .where(eq(knowledgeArticle.id, articleId));
    await saveTags(tx, articleId, values.tags);
    return { slug: existing.slug };
  });
}

export async function deleteArticle(
  actor: Actor,
  articleId: string,
): Promise<void> {
  await db.transaction(async (tx) => {
    await lockTags(tx);
    await requireManageableArticle(tx, actor, articleId);
    await tx.delete(knowledgeArticle).where(eq(knowledgeArticle.id, articleId));
    await deleteUnusedTags(tx);
  });
}
