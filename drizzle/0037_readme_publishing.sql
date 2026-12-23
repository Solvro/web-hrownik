CREATE TABLE "publication_target" (
	"id" text PRIMARY KEY NOT NULL,
	"repository" text NOT NULL,
	"last_commit_sha" text,
	"last_url" text,
	"pull_request_number" integer,
	"content_hash" text,
	"last_error" text,
	"repository_private" boolean,
	"published" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"skipped_hash" text,
	"skipped_reason" text,
	"removal_problem" text,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "publication_target_repository_unique" UNIQUE("repository")
);
--> statement-breakpoint
ALTER TABLE "project" ADD COLUMN "readme_auto_update" boolean DEFAULT false NOT NULL;