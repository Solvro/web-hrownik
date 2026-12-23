CREATE TYPE "public"."project_report_review" AS ENUM('accepted', 'returned');--> statement-breakpoint
CREATE TABLE "project_closing" (
	"project_id" text PRIMARY KEY NOT NULL,
	"started_at" timestamp DEFAULT now() NOT NULL,
	"document_created_at" timestamp,
	"document_created_by_id" text,
	"report_filled_at" timestamp,
	"report_filled_by_id" text,
	"submitted_at" timestamp,
	"submitted_by_id" text,
	"review" "project_report_review",
	"reviewed_at" timestamp,
	"reviewed_by_id" text,
	"review_comment" text,
	"github_issue_url" text,
	"github_issue_claimed_at" timestamp,
	"github_issue_closed_at" timestamp,
	"github_notice" text
);
--> statement-breakpoint
ALTER TABLE "project_closing" ADD CONSTRAINT "project_closing_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_closing" ADD CONSTRAINT "project_closing_document_created_by_id_member_id_fk" FOREIGN KEY ("document_created_by_id") REFERENCES "public"."member"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_closing" ADD CONSTRAINT "project_closing_report_filled_by_id_member_id_fk" FOREIGN KEY ("report_filled_by_id") REFERENCES "public"."member"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_closing" ADD CONSTRAINT "project_closing_submitted_by_id_member_id_fk" FOREIGN KEY ("submitted_by_id") REFERENCES "public"."member"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_closing" ADD CONSTRAINT "project_closing_reviewed_by_id_member_id_fk" FOREIGN KEY ("reviewed_by_id") REFERENCES "public"."member"("id") ON DELETE set null ON UPDATE no action;