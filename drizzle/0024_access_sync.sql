CREATE TYPE "public"."access_batch_status" AS ENUM('pending', 'completed');--> statement-breakpoint
CREATE TYPE "public"."access_event_result" AS ENUM('ok', 'error');--> statement-breakpoint
CREATE TYPE "public"."access_exception_kind" AS ENUM('keep', 'skip');--> statement-breakpoint
CREATE TYPE "public"."access_operation_kind" AS ENUM('invite', 'cancel_invite', 'add', 'remove', 'set_level', 'remove_from_platform', 'set_target_permission');--> statement-breakpoint
CREATE TYPE "public"."access_operation_status" AS ENUM('pending', 'running', 'succeeded', 'failed', 'skipped', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."access_provider" AS ENUM('discord', 'github', 'google_drive');--> statement-breakpoint
CREATE TYPE "public"."access_scan_kind" AS ENUM('full', 'member');--> statement-breakpoint
CREATE TYPE "public"."access_scan_status" AS ENUM('running', 'succeeded', 'failed', 'skipped');--> statement-breakpoint
CREATE TYPE "public"."access_subject_type" AS ENUM('member_status', 'section', 'role_definition', 'team', 'project');--> statement-breakpoint
CREATE TYPE "public"."access_target_kind" AS ENUM('discord_guild', 'discord_role', 'github_org', 'github_team', 'github_repo', 'drive');--> statement-breakpoint
CREATE TYPE "public"."external_account_disposition" AS ENUM('linked', 'unmatched', 'ignored');--> statement-breakpoint
CREATE TYPE "public"."external_account_link_source" AS ENUM('oauth', 'manual', 'matched');--> statement-breakpoint
CREATE TYPE "public"."external_membership_source" AS ENUM('scan', 'webhook', 'operation');--> statement-breakpoint
CREATE TYPE "public"."external_membership_state" AS ENUM('member', 'invited', 'invite_failed', 'collaborator');--> statement-breakpoint
CREATE TABLE "access_event" (
	"id" text PRIMARY KEY NOT NULL,
	"provider" "access_provider" NOT NULL,
	"action" text NOT NULL,
	"target_kind" "access_target_kind",
	"target_id" text,
	"external_account_id" text,
	"member_id" text,
	"operation_id" text,
	"subject_snapshot" jsonb NOT NULL,
	"result" "access_event_result" NOT NULL,
	"detail" text,
	"triggered_by_member_id" text,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "access_exception" (
	"id" text PRIMARY KEY NOT NULL,
	"provider" "access_provider" NOT NULL,
	"external_account_id" text,
	"member_id" text,
	"target_kind" "access_target_kind" NOT NULL,
	"target_id" text NOT NULL,
	"kind" "access_exception_kind" NOT NULL,
	"reason" text NOT NULL,
	"created_by_member_id" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"expires_at" timestamp,
	CONSTRAINT "access_exception_single_subject_check" CHECK (num_nonnulls("access_exception"."external_account_id", "access_exception"."member_id") = 1)
);
--> statement-breakpoint
CREATE TABLE "access_operation" (
	"id" text PRIMARY KEY NOT NULL,
	"batch_id" text NOT NULL,
	"position" integer NOT NULL,
	"provider" "access_provider" NOT NULL,
	"kind" "access_operation_kind" NOT NULL,
	"target_kind" "access_target_kind" NOT NULL,
	"target_id" text NOT NULL,
	"external_account_id" text,
	"member_id" text,
	"account_snapshot" jsonb,
	"access_level" text,
	"requires" text NOT NULL,
	"payload" jsonb NOT NULL,
	"status" "access_operation_status" DEFAULT 'pending' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"last_error" text,
	"next_attempt_at" timestamp,
	"result" jsonb,
	"executed_at" timestamp,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "access_operation_batch" (
	"id" text PRIMARY KEY NOT NULL,
	"provider" "access_provider" NOT NULL,
	"origin" text NOT NULL,
	"subject_snapshot" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"status" "access_batch_status" DEFAULT 'pending' NOT NULL,
	"created_by_member_id" text,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "access_rule" (
	"id" text PRIMARY KEY NOT NULL,
	"provider" "access_provider" NOT NULL,
	"subject_type" "access_subject_type" NOT NULL,
	"subject_id" text,
	"statuses" "member_status"[],
	"target_kind" "access_target_kind" NOT NULL,
	"target_id" text NOT NULL,
	"target_label" text,
	"access_level" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"created_by_member_id" text,
	CONSTRAINT "access_rule_subject_target_unique" UNIQUE NULLS NOT DISTINCT("provider","subject_type","subject_id","target_kind","target_id"),
	CONSTRAINT "access_rule_subject_check" CHECK (("access_rule"."subject_type" = 'member_status' AND "access_rule"."subject_id" IS NULL AND cardinality("access_rule"."statuses") > 0) OR ("access_rule"."subject_type" <> 'member_status' AND "access_rule"."subject_id" IS NOT NULL AND "access_rule"."statuses" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "access_scan" (
	"id" text PRIMARY KEY NOT NULL,
	"provider" "access_provider" NOT NULL,
	"kind" "access_scan_kind" NOT NULL,
	"member_id" text,
	"status" "access_scan_status" DEFAULT 'running' NOT NULL,
	"started_at" timestamp DEFAULT now() NOT NULL,
	"finished_at" timestamp,
	"error" text,
	"stats" jsonb,
	"triggered_by_member_id" text
);
--> statement-breakpoint
CREATE TABLE "access_target" (
	"id" text PRIMARY KEY NOT NULL,
	"provider" "access_provider" NOT NULL,
	"kind" "access_target_kind" NOT NULL,
	"external_id" text NOT NULL,
	"label" text NOT NULL,
	"parent_external_id" text,
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"manageable" boolean DEFAULT true NOT NULL,
	"delegation_disabled" boolean DEFAULT false NOT NULL,
	"deleted_at" timestamp,
	"seen_at" timestamp,
	CONSTRAINT "access_target_provider_kind_external_id_unique" UNIQUE("provider","kind","external_id")
);
--> statement-breakpoint
CREATE TABLE "external_account" (
	"id" text PRIMARY KEY NOT NULL,
	"provider" "access_provider" NOT NULL,
	"external_id" text NOT NULL,
	"handle" text,
	"display_name" text,
	"avatar_url" text,
	"member_id" text,
	"disposition" "external_account_disposition" DEFAULT 'unmatched' NOT NULL,
	"link_source" "external_account_link_source",
	"ignore_reason" text,
	"is_bot" boolean DEFAULT false NOT NULL,
	"is_owner" boolean DEFAULT false NOT NULL,
	"match_hints" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"first_seen_at" timestamp DEFAULT now() NOT NULL,
	"last_seen_at" timestamp,
	CONSTRAINT "external_account_provider_external_id_unique" UNIQUE("provider","external_id"),
	CONSTRAINT "external_account_member_provider_unique" UNIQUE("member_id","provider"),
	CONSTRAINT "external_account_link_check" CHECK (("external_account"."member_id" IS NOT NULL) = ("external_account"."disposition" = 'linked'))
);
--> statement-breakpoint
CREATE TABLE "external_membership" (
	"id" text PRIMARY KEY NOT NULL,
	"external_account_id" text NOT NULL,
	"provider" "access_provider" NOT NULL,
	"target_kind" "access_target_kind" NOT NULL,
	"target_id" text NOT NULL,
	"state" "external_membership_state" NOT NULL,
	"access_level" text,
	"external_ref" text,
	"expires_at" timestamp,
	"detail" text,
	"seen_via" "external_membership_source" NOT NULL,
	"seen_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "external_membership_account_target_unique" UNIQUE("external_account_id","target_kind","target_id")
);
--> statement-breakpoint
ALTER TABLE "access_event" ADD CONSTRAINT "access_event_external_account_id_external_account_id_fk" FOREIGN KEY ("external_account_id") REFERENCES "public"."external_account"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "access_event" ADD CONSTRAINT "access_event_member_id_member_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."member"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "access_event" ADD CONSTRAINT "access_event_operation_id_access_operation_id_fk" FOREIGN KEY ("operation_id") REFERENCES "public"."access_operation"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "access_event" ADD CONSTRAINT "access_event_triggered_by_member_id_member_id_fk" FOREIGN KEY ("triggered_by_member_id") REFERENCES "public"."member"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "access_exception" ADD CONSTRAINT "access_exception_external_account_id_external_account_id_fk" FOREIGN KEY ("external_account_id") REFERENCES "public"."external_account"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "access_exception" ADD CONSTRAINT "access_exception_member_id_member_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."member"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "access_exception" ADD CONSTRAINT "access_exception_created_by_member_id_member_id_fk" FOREIGN KEY ("created_by_member_id") REFERENCES "public"."member"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "access_operation" ADD CONSTRAINT "access_operation_batch_id_access_operation_batch_id_fk" FOREIGN KEY ("batch_id") REFERENCES "public"."access_operation_batch"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "access_operation" ADD CONSTRAINT "access_operation_external_account_id_external_account_id_fk" FOREIGN KEY ("external_account_id") REFERENCES "public"."external_account"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "access_operation" ADD CONSTRAINT "access_operation_member_id_member_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."member"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "access_operation_batch" ADD CONSTRAINT "access_operation_batch_created_by_member_id_member_id_fk" FOREIGN KEY ("created_by_member_id") REFERENCES "public"."member"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "access_rule" ADD CONSTRAINT "access_rule_created_by_member_id_member_id_fk" FOREIGN KEY ("created_by_member_id") REFERENCES "public"."member"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "access_scan" ADD CONSTRAINT "access_scan_member_id_member_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."member"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "access_scan" ADD CONSTRAINT "access_scan_triggered_by_member_id_member_id_fk" FOREIGN KEY ("triggered_by_member_id") REFERENCES "public"."member"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "external_account" ADD CONSTRAINT "external_account_member_id_member_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."member"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "external_membership" ADD CONSTRAINT "external_membership_external_account_id_external_account_id_fk" FOREIGN KEY ("external_account_id") REFERENCES "public"."external_account"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "access_event_provider_created_idx" ON "access_event" USING btree ("provider","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "access_event_member_idx" ON "access_event" USING btree ("member_id");--> statement-breakpoint
CREATE INDEX "access_event_operation_idx" ON "access_event" USING btree ("operation_id");--> statement-breakpoint
CREATE INDEX "access_operation_status_next_attempt_idx" ON "access_operation" USING btree ("status","next_attempt_at");--> statement-breakpoint
CREATE INDEX "access_operation_batch_idx" ON "access_operation" USING btree ("batch_id");--> statement-breakpoint
CREATE INDEX "access_scan_provider_kind_finished_idx" ON "access_scan" USING btree ("provider","kind","finished_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "external_account_provider_disposition_idx" ON "external_account" USING btree ("provider","disposition");--> statement-breakpoint
CREATE INDEX "external_membership_provider_target_idx" ON "external_membership" USING btree ("provider","target_kind","target_id");--> statement-breakpoint
-- Unlinking an account (including the FK's ON DELETE SET NULL when a member
-- is deleted) turns it into an unknown account, so it stays visible instead
-- of violating external_account_link_check.
CREATE FUNCTION "external_account_unlink"() RETURNS trigger AS $$
BEGIN
	IF NEW."member_id" IS NULL AND OLD."member_id" IS NOT NULL THEN
		NEW."disposition" := 'unmatched';
		NEW."link_source" := NULL;
	END IF;
	RETURN NEW;
END;
$$ LANGUAGE plpgsql;--> statement-breakpoint
CREATE TRIGGER "external_account_unlink"
BEFORE UPDATE OF "member_id" ON "external_account"
FOR EACH ROW EXECUTE FUNCTION "external_account_unlink"();--> statement-breakpoint
INSERT INTO "permission_grant" ("id", "permission_group_id", "resource", "action")
SELECT gen_random_uuid()::text, "permission_group"."id", grant_pair.resource, grant_pair.action
FROM "permission_group"
CROSS JOIN (VALUES ('integrations', 'read'), ('integrations', 'write')) AS grant_pair(resource, action)
WHERE "permission_group"."name" = 'Zarząd'
ON CONFLICT ("permission_group_id", "resource", "action") DO NOTHING;
