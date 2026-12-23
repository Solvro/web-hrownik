ALTER TYPE "public"."access_subject_type" ADD VALUE 'project_leads';--> statement-breakpoint
ALTER TABLE "access_exception" DROP CONSTRAINT "access_exception_single_subject_check";--> statement-breakpoint
ALTER TABLE "access_exception" ADD COLUMN "grantee_target_id" text;--> statement-breakpoint
ALTER TABLE "access_exception" ADD COLUMN "kept_level" text;--> statement-breakpoint
ALTER TABLE "access_exception" ADD COLUMN "expected_level" text;--> statement-breakpoint
CREATE UNIQUE INDEX "access_exception_grantee_keep_unique" ON "access_exception" USING btree ("provider","grantee_target_id","target_kind","target_id") WHERE "access_exception"."kind" = 'keep';--> statement-breakpoint
ALTER TABLE "access_exception" ADD CONSTRAINT "access_exception_single_subject_check" CHECK (num_nonnulls("access_exception"."external_account_id", "access_exception"."member_id", "access_exception"."grantee_target_id") = 1);