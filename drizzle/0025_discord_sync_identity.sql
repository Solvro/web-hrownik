ALTER TABLE "member" RENAME COLUMN "discord_id" TO "discord_handle_hint";--> statement-breakpoint
-- BEGIN CUSTOM SQL: move Discord role ids into access rules.
-- Must run before the columns are dropped. Only real snowflakes become rules;
-- free text that never was a role id is discarded with the column.
INSERT INTO "access_rule" ("id", "provider", "subject_type", "subject_id", "target_kind", "target_id")
SELECT gen_random_uuid()::text, 'discord', 'team', "id", 'discord_role', btrim("discord_role_id")
FROM "team"
WHERE btrim("discord_role_id") ~ '^[0-9]{17,20}$'
ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "access_rule" ("id", "provider", "subject_type", "subject_id", "target_kind", "target_id")
SELECT gen_random_uuid()::text, 'discord', 'role_definition', "id", 'discord_role', btrim("discord_role_id")
FROM "role_definition"
WHERE btrim("discord_role_id") ~ '^[0-9]{17,20}$'
ON CONFLICT DO NOTHING;--> statement-breakpoint
-- Rules may point at roles no scan has seen yet; the catalogue row lets the
-- matrix show them (the label is replaced by the first scan).
INSERT INTO "access_target" ("id", "provider", "kind", "external_id", "label")
SELECT gen_random_uuid()::text, 'discord', 'discord_role', "target_id", "target_id"
FROM "access_rule"
WHERE "provider" = 'discord' AND "target_kind" = 'discord_role'
ON CONFLICT DO NOTHING;--> statement-breakpoint
-- END CUSTOM SQL
ALTER TABLE "team" DROP COLUMN "discord_role_id";--> statement-breakpoint
ALTER TABLE "role_definition" DROP COLUMN "discord_role_id";
