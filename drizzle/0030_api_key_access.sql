CREATE TYPE "public"."api_audit_outcome" AS ENUM('saved', 'rejected');--> statement-breakpoint
CREATE TYPE "public"."api_audit_source" AS ENUM('api', 'mcp');--> statement-breakpoint
CREATE TYPE "public"."api_key_access" AS ENUM('read', 'write');--> statement-breakpoint
CREATE TABLE "api_audit_event" (
	"id" text PRIMARY KEY NOT NULL,
	"source" "api_audit_source" NOT NULL,
	"api_key_id" text,
	"api_key_name" text NOT NULL,
	"api_key_prefix" text NOT NULL,
	"actor_member_id" text,
	"command" text NOT NULL,
	"entity_type" text NOT NULL,
	"entity_id" text,
	"changed_fields" text[] NOT NULL,
	"outcome" "api_audit_outcome" NOT NULL,
	"error_code" text,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "api_key" ADD COLUMN "access" "api_key_access" DEFAULT 'read' NOT NULL;--> statement-breakpoint
ALTER TABLE "api_audit_event" ADD CONSTRAINT "api_audit_event_api_key_id_api_key_id_fk" FOREIGN KEY ("api_key_id") REFERENCES "public"."api_key"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "api_audit_event" ADD CONSTRAINT "api_audit_event_actor_member_id_member_id_fk" FOREIGN KEY ("actor_member_id") REFERENCES "public"."member"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "api_audit_event_created_at_idx" ON "api_audit_event" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "api_audit_event_api_key_id_idx" ON "api_audit_event" USING btree ("api_key_id");--> statement-breakpoint
CREATE INDEX "api_audit_event_entity_idx" ON "api_audit_event" USING btree ("entity_type","entity_id");