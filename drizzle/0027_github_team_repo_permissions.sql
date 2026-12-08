CREATE TYPE "public"."team_repository_permission" AS ENUM('pull', 'triage', 'push', 'maintain');--> statement-breakpoint
CREATE TABLE "github_team_repo_permission" (
	"id" text PRIMARY KEY NOT NULL,
	"team_id" text NOT NULL,
	"repo_id" text NOT NULL,
	"permission" text NOT NULL,
	"seen_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "github_team_repo_permission_unique" UNIQUE("team_id","repo_id")
);
--> statement-breakpoint
ALTER TABLE "team_repository" ADD COLUMN "permission" "team_repository_permission" DEFAULT 'push' NOT NULL;--> statement-breakpoint
INSERT INTO "access_rule" ("id", "provider", "subject_type", "subject_id", "target_kind", "target_id", "target_label", "access_level")
SELECT gen_random_uuid()::text, 'github', 'team', t."id", 'github_team', at."external_id", at."label", 'member'
FROM "team" t
JOIN "access_target" at ON at."provider" = 'github' AND at."kind" = 'github_team' AND at."deleted_at" IS NULL AND at."metadata"->>'slug' = t."github_team_slug"
WHERE t."github_team_slug" IS NOT NULL
ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "access_rule" ("id", "provider", "subject_type", "subject_id", "target_kind", "target_id", "target_label", "access_level")
SELECT gen_random_uuid()::text, 'github', 'role_definition', r."id", 'github_team', at."external_id", at."label", 'member'
FROM "role_definition" r
JOIN "access_target" at ON at."provider" = 'github' AND at."kind" = 'github_team' AND at."deleted_at" IS NULL AND at."metadata"->>'slug' = r."github_team_slug"
WHERE r."github_team_slug" IS NOT NULL
ON CONFLICT DO NOTHING;--> statement-breakpoint
ALTER TABLE "team" DROP COLUMN "github_team_slug";--> statement-breakpoint
ALTER TABLE "role_definition" DROP COLUMN "github_team_slug";