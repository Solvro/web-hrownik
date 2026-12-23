import { sql } from "drizzle-orm";
import {
  check,
  index,
  pgTable,
  primaryKey,
  text,
  timestamp,
} from "drizzle-orm/pg-core";

import { id } from "./columns.helpers";
import { knowledgeVisibilityEnum } from "./enums";
import { member } from "./members";
import { project } from "./projects";

export const knowledgeArticle = pgTable(
  "knowledge_article",
  {
    id: id(),
    title: text("title").notNull(),
    slug: text("slug").notNull().unique(),
    content: text("content").notNull(),
    visibility: knowledgeVisibilityEnum("visibility").notNull(),
    projectId: text("project_id").references(() => project.id, {
      onDelete: "cascade",
    }),
    authorMemberId: text("author_member_id").references(() => member.id, {
      onDelete: "set null",
    }),
    lastEditorMemberId: text("last_editor_member_id").references(
      () => member.id,
      { onDelete: "set null" },
    ),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (table) => [
    index("knowledge_article_project_idx").on(table.projectId),
    check(
      "knowledge_article_project_check",
      sql`${table.visibility} <> 'project' OR ${table.projectId} IS NOT NULL`,
    ),
  ],
);

export const knowledgeTag = pgTable("knowledge_tag", {
  id: id(),
  name: text("name").notNull(),
  slug: text("slug").notNull().unique(),
});

export const knowledgeArticleTag = pgTable(
  "knowledge_article_tag",
  {
    articleId: text("article_id")
      .notNull()
      .references(() => knowledgeArticle.id, { onDelete: "cascade" }),
    tagId: text("tag_id")
      .notNull()
      .references(() => knowledgeTag.id, { onDelete: "cascade" }),
  },
  (table) => [primaryKey({ columns: [table.articleId, table.tagId] })],
);
