CREATE TYPE "public"."budget_entry_status" AS ENUM('planned', 'approved', 'incurred', 'settled', 'rejected');--> statement-breakpoint
CREATE TYPE "public"."budget_entry_type" AS ENUM('income', 'expense');--> statement-breakpoint
CREATE TYPE "public"."budget_scope" AS ENUM('organization', 'project');--> statement-breakpoint
CREATE TABLE "budget" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"scope" "budget_scope" NOT NULL,
	"project_id" text,
	"fiscal_year" integer,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "budget_project_id_unique" UNIQUE("project_id"),
	CONSTRAINT "budget_fiscal_year_unique" UNIQUE("fiscal_year"),
	CONSTRAINT "budget_scope_check" CHECK (("budget"."scope" = 'organization' AND "budget"."project_id" IS NULL AND "budget"."fiscal_year" IS NOT NULL) OR ("budget"."scope" = 'project' AND "budget"."project_id" IS NOT NULL AND "budget"."fiscal_year" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "budget_category" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"type" "budget_entry_type" NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "budget_category_type_name_unique" UNIQUE("type","name")
);
--> statement-breakpoint
CREATE TABLE "budget_entry" (
	"id" text PRIMARY KEY NOT NULL,
	"budget_id" text NOT NULL,
	"category_id" text NOT NULL,
	"type" "budget_entry_type" NOT NULL,
	"status" "budget_entry_status" DEFAULT 'planned' NOT NULL,
	"title" text NOT NULL,
	"description" text,
	"planned_amount" bigint,
	"actual_amount" bigint,
	"planned_at" date,
	"occurred_at" date,
	"document_url" text,
	"approved_at" timestamp,
	"version" integer DEFAULT 1 NOT NULL,
	"created_by_member_id" text,
	"updated_by_member_id" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "budget_entry_amounts_check" CHECK (("budget_entry"."planned_amount" IS NULL OR "budget_entry"."planned_amount" > 0) AND ("budget_entry"."actual_amount" IS NULL OR "budget_entry"."actual_amount" > 0) AND ("budget_entry"."planned_amount" IS NOT NULL OR "budget_entry"."actual_amount" IS NOT NULL)),
	CONSTRAINT "budget_entry_dates_check" CHECK ("budget_entry"."planned_at" IS NOT NULL OR "budget_entry"."occurred_at" IS NOT NULL)
);
--> statement-breakpoint
ALTER TABLE "budget" ADD CONSTRAINT "budget_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "budget_entry" ADD CONSTRAINT "budget_entry_budget_id_budget_id_fk" FOREIGN KEY ("budget_id") REFERENCES "public"."budget"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "budget_entry" ADD CONSTRAINT "budget_entry_category_id_budget_category_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."budget_category"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "budget_entry" ADD CONSTRAINT "budget_entry_created_by_member_id_member_id_fk" FOREIGN KEY ("created_by_member_id") REFERENCES "public"."member"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "budget_entry" ADD CONSTRAINT "budget_entry_updated_by_member_id_member_id_fk" FOREIGN KEY ("updated_by_member_id") REFERENCES "public"."member"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "budget_entry_budget_status_idx" ON "budget_entry" USING btree ("budget_id","status");
--> statement-breakpoint
-- custom
INSERT INTO "permission_grant" ("id", "permission_group_id", "resource", "action")
SELECT gen_random_uuid()::text, "permission_group"."id", grant_pair.resource, grant_pair.action
FROM "permission_group"
CROSS JOIN (VALUES ('finances', 'read'), ('finances', 'write')) AS grant_pair(resource, action)
WHERE "permission_group"."name" = 'Zarząd'
ON CONFLICT ("permission_group_id", "resource", "action") DO NOTHING;--> statement-breakpoint
INSERT INTO "budget_category" ("id", "name", "type")
SELECT gen_random_uuid()::text, category.name, category.type::"budget_entry_type"
FROM (VALUES
	('Granty', 'income'),
	('Sponsorzy', 'income'),
	('Środki uczelniane', 'income'),
	('Zwroty', 'income'),
	('Inne wpływy', 'income'),
	('Infrastruktura', 'expense'),
	('Wydarzenia', 'expense'),
	('Materiały', 'expense'),
	('Delegacje', 'expense'),
	('Merch', 'expense'),
	('Inne wydatki', 'expense')
) AS category(name, type)
ON CONFLICT ("type", "name") DO NOTHING;
