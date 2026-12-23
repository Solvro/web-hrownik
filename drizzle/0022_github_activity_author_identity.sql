ALTER TABLE "github_activity_event" ALTER COLUMN "github_login" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "github_activity_event" ADD COLUMN "author_name" text;--> statement-breakpoint
ALTER TABLE "github_activity_event" ADD COLUMN "author_email" text;--> statement-breakpoint
UPDATE "github_activity_event" SET "author_name" = "github_login", "github_login" = NULL WHERE "github_login" !~ '^[A-Za-z0-9][A-Za-z0-9-]{0,38}$' AND "github_login" !~ '^[A-Za-z0-9][A-Za-z0-9-]{0,38}\[bot\]$';
