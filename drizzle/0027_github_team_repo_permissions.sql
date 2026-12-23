CREATE TYPE "public"."team_repository_permission" AS ENUM('pull', 'triage', 'push', 'maintain');--> statement-breakpoint
CREATE TABLE "github_legacy_team_slug" (
	"id" text PRIMARY KEY NOT NULL,
	"subject_type" "access_subject_type" NOT NULL,
	"subject_id" text NOT NULL,
	"slug" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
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
-- BEGIN CUSTOM SQL
INSERT INTO "access_rule" ("id", "provider", "subject_type", "subject_id", "target_kind", "target_id", "target_label", "access_level")
SELECT DISTINCT ON (t."id") gen_random_uuid()::text, 'github', 'team', t."id", 'github_team', at."external_id", at."label", 'member'
FROM "team" t
JOIN "access_target" at ON at."provider" = 'github' AND at."kind" = 'github_team' AND at."deleted_at" IS NULL AND lower(at."metadata"->>'slug') = lower(btrim(t."github_team_slug"))
WHERE t."github_team_slug" IS NOT NULL
ORDER BY t."id", at."external_id"
ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "access_rule" ("id", "provider", "subject_type", "subject_id", "target_kind", "target_id", "target_label", "access_level")
SELECT DISTINCT ON (r."id") gen_random_uuid()::text, 'github', 'role_definition', r."id", 'github_team', at."external_id", at."label", 'member'
FROM "role_definition" r
JOIN "access_target" at ON at."provider" = 'github' AND at."kind" = 'github_team' AND at."deleted_at" IS NULL AND lower(at."metadata"->>'slug') = lower(btrim(r."github_team_slug"))
WHERE r."github_team_slug" IS NOT NULL
ORDER BY r."id", at."external_id"
ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "github_legacy_team_slug" ("id", "subject_type", "subject_id", "slug")
SELECT gen_random_uuid()::text, 'team', t."id", btrim(t."github_team_slug")
FROM "team" t
WHERE btrim(coalesce(t."github_team_slug", '')) <> ''
  AND NOT EXISTS (SELECT 1 FROM "access_rule" ar WHERE ar."subject_type" = 'team' AND ar."subject_id" = t."id" AND ar."target_kind" = 'github_team');--> statement-breakpoint
INSERT INTO "github_legacy_team_slug" ("id", "subject_type", "subject_id", "slug")
SELECT gen_random_uuid()::text, 'role_definition', r."id", btrim(r."github_team_slug")
FROM "role_definition" r
WHERE btrim(coalesce(r."github_team_slug", '')) <> ''
  AND NOT EXISTS (SELECT 1 FROM "access_rule" ar WHERE ar."subject_type" = 'role_definition' AND ar."subject_id" = r."id" AND ar."target_kind" = 'github_team');--> statement-breakpoint
-- END CUSTOM SQL
ALTER TABLE "team" DROP COLUMN "github_team_slug";--> statement-breakpoint
ALTER TABLE "role_definition" DROP COLUMN "github_team_slug";