CREATE TYPE "public"."meeting_action_status" AS ENUM('open', 'done', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."meeting_presence" AS ENUM('present', 'absent', 'excused');--> statement-breakpoint
CREATE TYPE "public"."meeting_status" AS ENUM('planned', 'completed', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."meeting_type" AS ENUM('board', 'strategic', 'operational', 'other');--> statement-breakpoint
CREATE TABLE "board_meeting" (
	"id" text PRIMARY KEY NOT NULL,
	"title" text NOT NULL,
	"type" "meeting_type" DEFAULT 'board' NOT NULL,
	"status" "meeting_status" DEFAULT 'planned' NOT NULL,
	"scheduled_at" timestamp NOT NULL,
	"summary" text,
	"created_by_member_id" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "board_meeting_action_item" (
	"id" text PRIMARY KEY NOT NULL,
	"meeting_id" text NOT NULL,
	"agenda_item_id" text,
	"title" text NOT NULL,
	"description" text,
	"owner_member_id" text,
	"due_at" timestamp,
	"status" "meeting_action_status" DEFAULT 'open' NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "board_meeting_agenda_item" (
	"id" text PRIMARY KEY NOT NULL,
	"meeting_id" text NOT NULL,
	"title" text NOT NULL,
	"description" text,
	"owner_member_id" text,
	"position" integer NOT NULL,
	"decision_notes" text,
	"needs_follow_up" boolean DEFAULT false NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "board_meeting_attendee" (
	"meeting_id" text NOT NULL,
	"member_id" text NOT NULL,
	"presence" "meeting_presence",
	CONSTRAINT "board_meeting_attendee_meeting_id_member_id_pk" PRIMARY KEY("meeting_id","member_id")
);
--> statement-breakpoint
ALTER TABLE "board_meeting" ADD CONSTRAINT "board_meeting_created_by_member_id_member_id_fk" FOREIGN KEY ("created_by_member_id") REFERENCES "public"."member"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "board_meeting_action_item" ADD CONSTRAINT "board_meeting_action_item_meeting_id_board_meeting_id_fk" FOREIGN KEY ("meeting_id") REFERENCES "public"."board_meeting"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "board_meeting_action_item" ADD CONSTRAINT "board_meeting_action_item_agenda_item_id_board_meeting_agenda_item_id_fk" FOREIGN KEY ("agenda_item_id") REFERENCES "public"."board_meeting_agenda_item"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "board_meeting_action_item" ADD CONSTRAINT "board_meeting_action_item_owner_member_id_member_id_fk" FOREIGN KEY ("owner_member_id") REFERENCES "public"."member"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "board_meeting_agenda_item" ADD CONSTRAINT "board_meeting_agenda_item_meeting_id_board_meeting_id_fk" FOREIGN KEY ("meeting_id") REFERENCES "public"."board_meeting"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "board_meeting_agenda_item" ADD CONSTRAINT "board_meeting_agenda_item_owner_member_id_member_id_fk" FOREIGN KEY ("owner_member_id") REFERENCES "public"."member"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "board_meeting_attendee" ADD CONSTRAINT "board_meeting_attendee_meeting_id_board_meeting_id_fk" FOREIGN KEY ("meeting_id") REFERENCES "public"."board_meeting"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "board_meeting_attendee" ADD CONSTRAINT "board_meeting_attendee_member_id_member_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."member"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "board_meeting_scheduled_at_idx" ON "board_meeting" USING btree ("scheduled_at");--> statement-breakpoint
CREATE INDEX "board_meeting_action_item_meeting_idx" ON "board_meeting_action_item" USING btree ("meeting_id");--> statement-breakpoint
CREATE INDEX "board_meeting_action_item_owner_idx" ON "board_meeting_action_item" USING btree ("owner_member_id");--> statement-breakpoint
CREATE INDEX "board_meeting_agenda_item_meeting_idx" ON "board_meeting_agenda_item" USING btree ("meeting_id");--> statement-breakpoint
CREATE INDEX "board_meeting_attendee_member_idx" ON "board_meeting_attendee" USING btree ("member_id");
--> statement-breakpoint
-- custom
INSERT INTO "permission_grant" ("id", "permission_group_id", "resource", "action")
SELECT gen_random_uuid()::text, "permission_group"."id", grant_pair.resource, grant_pair.action
FROM "permission_group"
CROSS JOIN (VALUES ('meetings', 'read'), ('meetings', 'write')) AS grant_pair(resource, action)
WHERE "permission_group"."name" = 'Zarząd'
ON CONFLICT ("permission_group_id", "resource", "action") DO NOTHING;
