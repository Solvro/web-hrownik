CREATE TYPE "public"."access_link_request_status" AS ENUM('pending', 'approved', 'rejected', 'superseded');--> statement-breakpoint
CREATE TABLE "access_link_request" (
	"id" text PRIMARY KEY NOT NULL,
	"member_id" text NOT NULL,
	"provider" "access_provider" NOT NULL,
	"external_id" text NOT NULL,
	"handle" text,
	"display_name" text,
	"avatar_url" text,
	"status" "access_link_request_status" DEFAULT 'pending' NOT NULL,
	"decided_by_member_id" text,
	"decided_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "access_link_request" ADD CONSTRAINT "access_link_request_member_id_member_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."member"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "access_link_request" ADD CONSTRAINT "access_link_request_decided_by_member_id_member_id_fk" FOREIGN KEY ("decided_by_member_id") REFERENCES "public"."member"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "access_link_request_pending_unique" ON "access_link_request" USING btree ("member_id","provider") WHERE "access_link_request"."status" = 'pending';