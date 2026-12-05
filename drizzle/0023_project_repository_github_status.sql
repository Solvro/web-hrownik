CREATE TYPE "public"."repository_github_status" AS ENUM('active', 'archived', 'deleted', 'transferred');--> statement-breakpoint
ALTER TABLE "project_repository" ADD COLUMN "github_status" "repository_github_status" DEFAULT 'active' NOT NULL;--> statement-breakpoint
ALTER TABLE "project_repository" ADD COLUMN "github_status_changed_at" timestamp;