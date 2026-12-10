-- custom SQL: carry known external contributors over to the account inventory
-- where the login is already there (the scan marks the rest); then retire the table.
UPDATE "external_account" SET "disposition" = 'ignored', "ignore_reason" = 'zewnętrzny kontrybutor'
WHERE "provider" = 'github' AND "disposition" = 'unmatched' AND "member_id" IS NULL
  AND lower("handle") IN (SELECT lower("github_login") FROM "github_external_contributor");--> statement-breakpoint
-- end custom SQL
DROP TABLE "github_external_contributor" CASCADE;
