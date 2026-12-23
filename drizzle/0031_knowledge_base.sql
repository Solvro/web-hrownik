CREATE TYPE "public"."knowledge_visibility" AS ENUM('all_members', 'board', 'project_leads', 'project');--> statement-breakpoint
CREATE TABLE "knowledge_article" (
	"id" text PRIMARY KEY NOT NULL,
	"title" text NOT NULL,
	"slug" text NOT NULL,
	"content" text NOT NULL,
	"visibility" "knowledge_visibility" NOT NULL,
	"project_id" text,
	"author_member_id" text,
	"last_editor_member_id" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "knowledge_article_slug_unique" UNIQUE("slug"),
	CONSTRAINT "knowledge_article_project_check" CHECK ("knowledge_article"."visibility" <> 'project' OR "knowledge_article"."project_id" IS NOT NULL)
);
--> statement-breakpoint
CREATE TABLE "knowledge_article_tag" (
	"article_id" text NOT NULL,
	"tag_id" text NOT NULL,
	CONSTRAINT "knowledge_article_tag_article_id_tag_id_pk" PRIMARY KEY("article_id","tag_id")
);
--> statement-breakpoint
CREATE TABLE "knowledge_tag" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"slug" text NOT NULL,
	CONSTRAINT "knowledge_tag_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
ALTER TABLE "knowledge_article" ADD CONSTRAINT "knowledge_article_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge_article" ADD CONSTRAINT "knowledge_article_author_member_id_member_id_fk" FOREIGN KEY ("author_member_id") REFERENCES "public"."member"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge_article" ADD CONSTRAINT "knowledge_article_last_editor_member_id_member_id_fk" FOREIGN KEY ("last_editor_member_id") REFERENCES "public"."member"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge_article_tag" ADD CONSTRAINT "knowledge_article_tag_article_id_knowledge_article_id_fk" FOREIGN KEY ("article_id") REFERENCES "public"."knowledge_article"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge_article_tag" ADD CONSTRAINT "knowledge_article_tag_tag_id_knowledge_tag_id_fk" FOREIGN KEY ("tag_id") REFERENCES "public"."knowledge_tag"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "knowledge_article_project_idx" ON "knowledge_article" USING btree ("project_id");--> statement-breakpoint
-- custom
INSERT INTO "permission_grant" ("id", "permission_group_id", "resource", "action")
SELECT gen_random_uuid()::text, "permission_group"."id", 'knowledge', 'write'
FROM "permission_group"
WHERE "permission_group"."name" = 'Zarząd'
ON CONFLICT ("permission_group_id", "resource", "action") DO NOTHING;
