import { sql } from "drizzle-orm";
import {
  bigint,
  check,
  date,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  unique,
} from "drizzle-orm/pg-core";

import { id } from "./columns.helpers";
import {
  budgetEntryStatusEnum,
  budgetEntryTypeEnum,
  budgetScopeEnum,
} from "./enums";
import { member } from "./members";
import { project } from "./projects";

/**
 * The club has one budget per calendar year and one per project. The project
 * budget is created together with its first entry.
 */
export const budget = pgTable(
  "budget",
  {
    id: id(),
    name: text("name").notNull(),
    scope: budgetScopeEnum("scope").notNull(),
    projectId: text("project_id")
      .unique()
      .references(() => project.id, { onDelete: "cascade" }),
    fiscalYear: integer("fiscal_year").unique(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (table) => [
    check(
      "budget_scope_check",
      sql`(${table.scope} = 'organization' AND ${table.projectId} IS NULL AND ${table.fiscalYear} IS NOT NULL) OR (${table.scope} = 'project' AND ${table.projectId} IS NOT NULL AND ${table.fiscalYear} IS NULL)`,
    ),
  ],
);

export const budgetCategory = pgTable(
  "budget_category",
  {
    id: id(),
    name: text("name").notNull(),
    type: budgetEntryTypeEnum("type").notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (table) => [
    unique("budget_category_type_name_unique").on(table.type, table.name),
  ],
);

/** Amounts are PLN in grosze, never floats. Days are plain dates (no zone). */
export const budgetEntry = pgTable(
  "budget_entry",
  {
    id: id(),
    budgetId: text("budget_id")
      .notNull()
      .references(() => budget.id, { onDelete: "cascade" }),
    categoryId: text("category_id")
      .notNull()
      .references(() => budgetCategory.id, { onDelete: "restrict" }),
    type: budgetEntryTypeEnum("type").notNull(),
    status: budgetEntryStatusEnum("status").notNull().default("planned"),
    title: text("title").notNull(),
    description: text("description"),
    plannedAmount: bigint("planned_amount", { mode: "number" }),
    actualAmount: bigint("actual_amount", { mode: "number" }),
    plannedAt: date("planned_at", { mode: "string" }),
    occurredAt: date("occurred_at", { mode: "string" }),
    documentUrl: text("document_url"),
    // Set when finance approves the entry, cleared when it goes back to
    // planned or rejected. A lead can't rewrite an approved entry's plan.
    approvedAt: timestamp("approved_at"),
    // Bumped on every save, so a form opened before it can't overwrite it.
    version: integer("version").notNull().default(1),
    createdByMemberId: text("created_by_member_id").references(
      () => member.id,
      { onDelete: "set null" },
    ),
    updatedByMemberId: text("updated_by_member_id").references(
      () => member.id,
      { onDelete: "set null" },
    ),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (table) => [
    index("budget_entry_budget_status_idx").on(table.budgetId, table.status),
    check(
      "budget_entry_amounts_check",
      sql`(${table.plannedAmount} IS NULL OR ${table.plannedAmount} > 0) AND (${table.actualAmount} IS NULL OR ${table.actualAmount} > 0) AND (${table.plannedAmount} IS NOT NULL OR ${table.actualAmount} IS NOT NULL)`,
    ),
    check(
      "budget_entry_dates_check",
      sql`${table.plannedAt} IS NOT NULL OR ${table.occurredAt} IS NOT NULL`,
    ),
  ],
);
