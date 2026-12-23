import type { SQL } from "drizzle-orm";
import {
  and,
  asc,
  count,
  desc,
  eq,
  gte,
  ilike,
  lte,
  ne,
  or,
  sql,
} from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";

import type { DatabaseExecutor } from "@/db";
import { db } from "@/db";
import { budget, budgetCategory, budgetEntry } from "@/db/schema/budgets";
import { project } from "@/db/schema/projects";
import type { BudgetEntryFilters } from "@/lib/schemas/budgets";

export const EXPORT_LIMIT = 5000;

/** The day an entry counts to: when it happened, else when it was planned. */
const effectiveDay = sql<string>`coalesce(${budgetEntry.occurredAt}, ${budgetEntry.plannedAt})`;
const effectiveYear = sql<number>`extract(year from ${effectiveDay})::int`;

export interface BudgetSummary {
  plannedIncome: number;
  plannedExpenses: number;
  actualIncome: number;
  actualExpenses: number;
  /** Approved expenses that haven't happened yet. */
  committedExpenses: number;
  /** Entries that happened but aren't settled yet. */
  unsettledCount: number;
  plannedBalance: number;
  actualBalance: number;
  /** Actual balance minus planned balance. */
  difference: number;
  /** What is actually there, minus what is already promised. */
  available: number;
}

const total = (amount: AnyPgColumn, condition: SQL) =>
  sql<number>`coalesce(sum(${amount}) filter (where ${condition}), 0)::bigint`.mapWith(
    Number,
  );

const counted = sql`${budgetEntry.status} <> 'rejected'`;
const happened = sql`${budgetEntry.status} in ('incurred', 'settled')`;
const isIncome = sql`${budgetEntry.type} = 'income'`;
const isExpense = sql`${budgetEntry.type} = 'expense'`;

const summaryColumns = {
  plannedIncome: total(
    budgetEntry.plannedAmount,
    sql`${counted} and ${isIncome}`,
  ),
  plannedExpenses: total(
    budgetEntry.plannedAmount,
    sql`${counted} and ${isExpense}`,
  ),
  actualIncome: total(
    budgetEntry.actualAmount,
    sql`${happened} and ${isIncome}`,
  ),
  actualExpenses: total(
    budgetEntry.actualAmount,
    sql`${happened} and ${isExpense}`,
  ),
  committedExpenses: total(
    budgetEntry.plannedAmount,
    sql`${budgetEntry.status} = 'approved' and ${isExpense}`,
  ),
  unsettledCount:
    sql<number>`count(*) filter (where ${budgetEntry.status} = 'incurred')`.mapWith(
      Number,
    ),
};

type SummaryParts = Omit<
  BudgetSummary,
  "plannedBalance" | "actualBalance" | "difference" | "available"
>;

export function completeSummary(parts: SummaryParts): BudgetSummary {
  const plannedBalance = parts.plannedIncome - parts.plannedExpenses;
  const actualBalance = parts.actualIncome - parts.actualExpenses;
  return {
    ...parts,
    plannedBalance,
    actualBalance,
    difference: actualBalance - plannedBalance,
    available: actualBalance - parts.committedExpenses,
  };
}

export const emptySummary: BudgetSummary = completeSummary({
  plannedIncome: 0,
  plannedExpenses: 0,
  actualIncome: 0,
  actualExpenses: 0,
  committedExpenses: 0,
  unsettledCount: 0,
});

/** Summed in SQL. Rejected entries never count. */
export async function summarizeBudget(
  budgetId: string,
  executor: DatabaseExecutor = db,
): Promise<BudgetSummary> {
  const [row] = await executor
    .select(summaryColumns)
    .from(budgetEntry)
    .where(eq(budgetEntry.budgetId, budgetId));
  return completeSummary(row);
}

export interface ProjectBudgetComparison {
  projectId: string;
  projectName: string;
  projectSlug: string;
  summary: BudgetSummary;
}

/**
 * Every project budget's summary for one year (entries count to the year
 * they happened in, else the year they were planned for), and their total.
 */
export async function compareProjectBudgets(year: number): Promise<{
  projects: ProjectBudgetComparison[];
  total: BudgetSummary;
}> {
  const rows = await db
    .select({
      projectId: project.id,
      projectName: project.name,
      projectSlug: project.slug,
      ...summaryColumns,
    })
    .from(budgetEntry)
    .innerJoin(budget, eq(budget.id, budgetEntry.budgetId))
    .innerJoin(project, eq(project.id, budget.projectId))
    .where(and(eq(budget.scope, "project"), sql`${effectiveYear} = ${year}`))
    .groupBy(project.id)
    .orderBy(asc(project.name));
  const projects = rows.map(
    ({ projectId, projectName, projectSlug, ...parts }) => ({
      projectId,
      projectName,
      projectSlug,
      summary: completeSummary(parts),
    }),
  );
  const [totals] = await db
    .select(summaryColumns)
    .from(budgetEntry)
    .innerJoin(budget, eq(budget.id, budgetEntry.budgetId))
    .where(and(eq(budget.scope, "project"), sql`${effectiveYear} = ${year}`));
  return { projects, total: completeSummary(totals) };
}

export async function findOrganizationBudget(year: number) {
  return db.query.budget.findFirst({
    where: and(eq(budget.scope, "organization"), eq(budget.fiscalYear, year)),
  });
}

export async function findProjectBudget(projectId: string) {
  return db.query.budget.findFirst({ where: eq(budget.projectId, projectId) });
}

/** Years that have a club budget, newest first. */
export async function listBudgetYears(): Promise<number[]> {
  const rows = await db
    .select({ year: budget.fiscalYear })
    .from(budget)
    .where(eq(budget.scope, "organization"))
    .orderBy(desc(budget.fiscalYear));
  return rows.flatMap(({ year }) => (year === null ? [] : [year]));
}

/** Escapes LIKE wildcards so a search for "100%" finds "100%". */
function likePattern(text: string): string {
  return `%${text.replaceAll(/[\\%_]/gu, (char) => `\\${char}`)}%`;
}

function filterConditions(budgetId: string, filters: BudgetEntryFilters) {
  const conditions: (SQL | undefined)[] = [eq(budgetEntry.budgetId, budgetId)];
  if (filters.type !== undefined) {
    conditions.push(eq(budgetEntry.type, filters.type));
  }
  if (filters.status !== undefined) {
    conditions.push(eq(budgetEntry.status, filters.status));
  }
  if (filters.categoryId !== undefined) {
    conditions.push(eq(budgetEntry.categoryId, filters.categoryId));
  }
  if (filters.from !== undefined) {
    conditions.push(gte(effectiveDay, filters.from));
  }
  if (filters.to !== undefined) {
    conditions.push(lte(effectiveDay, filters.to));
  }
  if (filters.q !== "") {
    const pattern = likePattern(filters.q);
    conditions.push(
      or(
        ilike(budgetEntry.title, pattern),
        ilike(budgetEntry.description, pattern),
        ilike(budgetCategory.name, pattern),
      ),
    );
  }
  return and(...conditions);
}

const sortOrders = {
  "date-desc": [desc(effectiveDay), desc(budgetEntry.createdAt)],
  "date-asc": [asc(effectiveDay), asc(budgetEntry.createdAt)],
  "amount-desc": [
    desc(
      sql`coalesce(${budgetEntry.actualAmount}, ${budgetEntry.plannedAmount})`,
    ),
  ],
  "amount-asc": [
    asc(
      sql`coalesce(${budgetEntry.actualAmount}, ${budgetEntry.plannedAmount})`,
    ),
  ],
  "title-asc": [asc(budgetEntry.title)],
} as const;

export async function listBudgetEntries(
  budgetId: string,
  filters: BudgetEntryFilters,
  options: { all?: boolean } = {},
) {
  const where = filterConditions(budgetId, filters);
  const base = db
    .select({
      id: budgetEntry.id,
      type: budgetEntry.type,
      status: budgetEntry.status,
      title: budgetEntry.title,
      description: budgetEntry.description,
      plannedAmount: budgetEntry.plannedAmount,
      actualAmount: budgetEntry.actualAmount,
      plannedAt: budgetEntry.plannedAt,
      occurredAt: budgetEntry.occurredAt,
      documentUrl: budgetEntry.documentUrl,
      approvedAt: budgetEntry.approvedAt,
      version: budgetEntry.version,
      categoryId: budgetEntry.categoryId,
      categoryName: budgetCategory.name,
    })
    .from(budgetEntry)
    .innerJoin(budgetCategory, eq(budgetCategory.id, budgetEntry.categoryId))
    .where(where)
    .orderBy(...sortOrders[filters.sort], asc(budgetEntry.id));
  const [{ total: matching }] = await db
    .select({ total: count() })
    .from(budgetEntry)
    .innerJoin(budgetCategory, eq(budgetCategory.id, budgetEntry.categoryId))
    .where(where);
  // A stale link to a page past the end shows the last page instead.
  const page = Math.min(
    filters.page,
    Math.max(1, Math.ceil(matching / filters.pageSize)),
  );
  const rows =
    options.all === true
      ? await base.limit(EXPORT_LIMIT)
      : await base
          .limit(filters.pageSize)
          .offset((page - 1) * filters.pageSize);
  return { rows, total: matching, page };
}

export async function findBudgetEntry(entryId: string) {
  const rows = await db
    .select({
      entry: budgetEntry,
      scope: budget.scope,
      projectId: budget.projectId,
      fiscalYear: budget.fiscalYear,
    })
    .from(budgetEntry)
    .innerJoin(budget, eq(budget.id, budgetEntry.budgetId))
    .where(eq(budgetEntry.id, entryId));
  return rows.at(0);
}

/** What a list or a form needs. Usage counts span every budget: see `listBudgetCategoriesWithUses`. */
export async function listBudgetCategories() {
  return db
    .select({
      id: budgetCategory.id,
      name: budgetCategory.name,
      type: budgetCategory.type,
    })
    .from(budgetCategory)
    .orderBy(asc(budgetCategory.type), asc(budgetCategory.name));
}

/** For the category manager only: counts entries of all budgets. */
export async function listBudgetCategoriesWithUses() {
  return db
    .select({
      id: budgetCategory.id,
      name: budgetCategory.name,
      type: budgetCategory.type,
      uses: count(budgetEntry.id),
    })
    .from(budgetCategory)
    .leftJoin(budgetEntry, eq(budgetEntry.categoryId, budgetCategory.id))
    .groupBy(budgetCategory.id)
    .orderBy(asc(budgetCategory.type), asc(budgetCategory.name));
}

/** Entries of a project's budget that are past the plan, which block deleting the project. */
export async function countProjectBudgetCommitments(
  projectId: string,
  executor: DatabaseExecutor = db,
): Promise<number> {
  const [row] = await executor
    .select({ total: count() })
    .from(budgetEntry)
    .innerJoin(budget, eq(budget.id, budgetEntry.budgetId))
    .where(
      and(
        eq(budget.projectId, projectId),
        ne(budgetEntry.status, "planned"),
        ne(budgetEntry.status, "rejected"),
      ),
    );
  return row.total;
}
