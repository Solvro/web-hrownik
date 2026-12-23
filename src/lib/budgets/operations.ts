import { and, eq, sql } from "drizzle-orm";

import type { Transaction } from "@/db";
import { db } from "@/db";
import { budget, budgetCategory, budgetEntry } from "@/db/schema/budgets";
import { project } from "@/db/schema/projects";
import type { Actor } from "@/lib/actor";
import { OperationError } from "@/lib/operation-error";
import { STALE_FORM_MESSAGE } from "@/lib/roles/messages";
import type {
  BudgetCategoryFormValues,
  BudgetEntryFilters,
  BudgetEntryFormValues,
  BudgetTarget,
} from "@/lib/schemas/budgets";
import {
  budgetCategoryFormSchema,
  budgetEntryFiltersSchema,
  budgetEntryFormSchema,
  budgetTargetSchema,
  budgetYearSchema,
} from "@/lib/schemas/budgets";
import { emptyToNull } from "@/lib/utils";

import type { BudgetAccess } from "./access";
import {
  canViewFinances,
  canWriteFinances,
  organizationBudgetAccess,
  projectBudgetAccess,
} from "./access";
import {
  ENTRY_LOCKED,
  FINANCE_VIEW_DENIED,
  FINANCE_WRITE_DENIED,
  STATUS_DENIED,
} from "./messages";
import { formatMoneyInput, parseMoney } from "./money";
import {
  compareProjectBudgets,
  emptySummary,
  findBudgetEntry,
  findOrganizationBudget,
  findProjectBudget,
  listBudgetCategories,
  listBudgetCategoriesWithUses,
  listBudgetEntries,
  listBudgetYears,
  summarizeBudget,
} from "./queries";
import {
  creatableStatuses,
  entryRights,
  nextApprovedAt,
  statusNeedsActuals,
} from "./rules";

function assertFinanceView(actor: Actor) {
  if (!canViewFinances(actor.permissions)) {
    throw new OperationError("forbidden", FINANCE_VIEW_DENIED);
  }
}

function assertFinanceWrite(actor: Actor) {
  if (!canWriteFinances(actor.permissions)) {
    throw new OperationError("forbidden", FINANCE_WRITE_DENIED);
  }
}

function targetAccess(actor: Actor, target: BudgetTarget): BudgetAccess {
  return target.scope === "organization"
    ? organizationBudgetAccess(actor.permissions)
    : projectBudgetAccess(actor.permissions, target.projectId);
}

function assertCanView(access: BudgetAccess) {
  if (!access.canView) {
    throw new OperationError("forbidden", FINANCE_VIEW_DENIED);
  }
}

// ---------------------------------------------------------------- reading

/** The club's budget for a year: summary, entries and who may do what. */
export async function loadOrganizationBudget(
  actor: Actor,
  year: number,
  filtersInput: Partial<BudgetEntryFilters> = {},
) {
  const access = organizationBudgetAccess(actor.permissions);
  assertCanView(access);
  const filters = budgetEntryFiltersSchema.parse(filtersInput);
  const found = await findOrganizationBudget(budgetYearSchema.parse(year));
  const [summary, entries, years, categories] = await Promise.all([
    found === undefined ? emptySummary : summarizeBudget(found.id),
    found === undefined
      ? { rows: [], total: 0, page: 1 }
      : listBudgetEntries(found.id, filters),
    listBudgetYears(),
    listBudgetCategories(),
  ]);
  return {
    budget: found,
    access,
    summary,
    entries,
    years,
    categories,
    filters,
  };
}

/** A project's budget; `budget` is missing until its first entry. */
export async function loadProjectBudget(
  actor: Actor,
  projectId: string,
  filtersInput: Partial<BudgetEntryFilters> = {},
) {
  const access = projectBudgetAccess(actor.permissions, projectId);
  assertCanView(access);
  const filters = budgetEntryFiltersSchema.parse(filtersInput);
  const found = await findProjectBudget(projectId);
  const [summary, entries, categories] = await Promise.all([
    found === undefined ? emptySummary : summarizeBudget(found.id),
    found === undefined
      ? { rows: [], total: 0, page: 1 }
      : listBudgetEntries(found.id, filters),
    listBudgetCategories(),
  ]);
  return { budget: found, access, summary, entries, categories, filters };
}

/** Project budgets side by side, with the club's budget of the same year. */
export async function loadBudgetComparison(actor: Actor, year: number) {
  assertFinanceView(actor);
  budgetYearSchema.parse(year);
  const [comparison, organization, years] = await Promise.all([
    compareProjectBudgets(year),
    findOrganizationBudget(year),
    listBudgetYears(),
  ]);
  return {
    ...comparison,
    organization:
      organization === undefined
        ? null
        : await summarizeBudget(organization.id),
    years,
  };
}

/** An entry with what the actor may do to it, for the edit page. */
export async function loadBudgetEntry(actor: Actor, entryId: string) {
  const found = await findBudgetEntry(entryId);
  if (found === undefined) {
    throw new OperationError("not_found", "Nie znaleziono pozycji budżetu.");
  }
  const target = targetOf(found);
  const access = targetAccess(actor, target);
  assertCanView(access);
  return {
    ...found,
    target,
    access,
    rights: entryRights(
      access,
      found.entry.status,
      found.entry.approvedAt !== null,
    ),
    categories: await listBudgetCategories(),
  };
}

function targetOf(found: {
  scope: "organization" | "project";
  projectId: string | null;
  fiscalYear: number | null;
}): BudgetTarget {
  return found.scope === "project" && found.projectId !== null
    ? { scope: "project", projectId: found.projectId }
    : { scope: "organization", year: found.fiscalYear ?? 0 };
}

/** For the category manager, with how often each category is used. */
export async function listBudgetCategoriesFor(actor: Actor) {
  assertFinanceWrite(actor);
  return listBudgetCategoriesWithUses();
}

/** Names only, for the form of someone who may write to the club budget. */
export async function listCategoryOptionsFor(actor: Actor) {
  assertFinanceWrite(actor);
  return listBudgetCategories();
}

/** Every entry matching the filters (up to a limit), for the CSV export. */
export async function loadEntriesForExport(
  actor: Actor,
  target: BudgetTarget,
  filtersInput: Partial<BudgetEntryFilters>,
) {
  const parsedTarget = budgetTargetSchema.parse(target);
  assertCanView(targetAccess(actor, parsedTarget));
  const filters = budgetEntryFiltersSchema.parse(filtersInput);
  const found =
    parsedTarget.scope === "organization"
      ? await findOrganizationBudget(parsedTarget.year)
      : await findProjectBudget(parsedTarget.projectId);
  if (found === undefined) {
    return [];
  }
  const { rows } = await listBudgetEntries(found.id, filters, { all: true });
  return rows;
}

// ---------------------------------------------------------------- writing

async function ensureBudget(tx: Transaction, target: BudgetTarget) {
  if (target.scope === "organization") {
    await tx
      .insert(budget)
      .values({
        name: `Budżet koła ${target.year}`,
        scope: "organization",
        fiscalYear: target.year,
      })
      .onConflictDoNothing();
    const [row] = await tx
      .select()
      .from(budget)
      .where(
        and(
          eq(budget.scope, "organization"),
          eq(budget.fiscalYear, target.year),
        ),
      );
    return row;
  }
  const owners = await tx
    .select({ name: project.name })
    .from(project)
    .where(eq(project.id, target.projectId));
  const owner = owners.at(0);
  if (owner === undefined) {
    throw new OperationError("not_found", "Nie znaleziono projektu.");
  }
  await tx
    .insert(budget)
    .values({
      name: `Budżet projektu ${owner.name}`,
      scope: "project",
      projectId: target.projectId,
    })
    .onConflictDoNothing();
  const [row] = await tx
    .select()
    .from(budget)
    .where(eq(budget.projectId, target.projectId));
  return row;
}

export async function createOrganizationBudget(actor: Actor, year: number) {
  assertFinanceWrite(actor);
  const target = budgetTargetSchema.parse({ scope: "organization", year });
  return db.transaction(async (tx) => ensureBudget(tx, target));
}

async function assertCategoryMatches(
  categoryId: string,
  type: "income" | "expense",
) {
  const category = await db.query.budgetCategory.findFirst({
    where: eq(budgetCategory.id, categoryId),
  });
  if (category === undefined) {
    throw new OperationError(
      "invalid",
      "Wybierz kategorię z listy.",
      "categoryId",
    );
  }
  if (category.type !== type) {
    throw new OperationError(
      "invalid",
      "Ta kategoria jest dla innego rodzaju pozycji.",
      "categoryId",
    );
  }
}

function entryColumns(values: BudgetEntryFormValues) {
  // What actually happened only exists for incurred and settled entries.
  const happened = statusNeedsActuals(values.status);
  return {
    type: values.type,
    categoryId: values.categoryId,
    status: values.status,
    title: values.title,
    description: emptyToNull(values.description),
    plannedAmount:
      values.plannedAmount === "" ? null : parseMoney(values.plannedAmount),
    actualAmount:
      happened && values.actualAmount !== ""
        ? parseMoney(values.actualAmount)
        : null,
    plannedAt: emptyToNull(values.plannedAt),
    occurredAt: happened ? emptyToNull(values.occurredAt) : null,
    documentUrl: emptyToNull(values.documentUrl),
  };
}

/** What a stored entry looks like in the form, to merge restricted edits into. */
function toFormValues(
  entry: typeof budgetEntry.$inferSelect,
): BudgetEntryFormValues {
  return {
    type: entry.type,
    categoryId: entry.categoryId,
    status: entry.status,
    title: entry.title,
    description: entry.description ?? "",
    plannedAmount:
      entry.plannedAmount === null ? "" : formatMoneyInput(entry.plannedAmount),
    actualAmount:
      entry.actualAmount === null ? "" : formatMoneyInput(entry.actualAmount),
    plannedAt: entry.plannedAt ?? "",
    occurredAt: entry.occurredAt ?? "",
    documentUrl: entry.documentUrl ?? "",
  };
}

export async function createBudgetEntry(
  actor: Actor,
  targetInput: BudgetTarget,
  input: BudgetEntryFormValues,
) {
  const target = budgetTargetSchema.parse(targetInput);
  const values = budgetEntryFormSchema.parse(input);
  const access = targetAccess(actor, target);
  if (!access.finance && !access.lead) {
    throw new OperationError("forbidden", FINANCE_WRITE_DENIED);
  }
  if (!creatableStatuses(access).includes(values.status)) {
    throw new OperationError("forbidden", STATUS_DENIED, "status");
  }
  await assertCategoryMatches(values.categoryId, values.type);
  return db.transaction(async (tx) => {
    const owner = await ensureBudget(tx, target);
    const [created] = await tx
      .insert(budgetEntry)
      .values({
        ...entryColumns(values),
        approvedAt: access.finance
          ? nextApprovedAt(values.status, null, new Date())
          : null,
        budgetId: owner.id,
        createdByMemberId: actor.permissions.memberId,
        updatedByMemberId: actor.permissions.memberId,
      })
      .returning();
    return created;
  });
}

export async function updateBudgetEntry(
  actor: Actor,
  entryId: string,
  input: BudgetEntryFormValues,
) {
  const found = await findBudgetEntry(entryId);
  if (found === undefined) {
    throw new OperationError("not_found", "Nie znaleziono pozycji budżetu.");
  }
  const access = targetAccess(actor, targetOf(found));
  assertCanView(access);
  const rights = entryRights(
    access,
    found.entry.status,
    found.entry.approvedAt !== null,
  );
  if (!rights.canEdit) {
    throw new OperationError("forbidden", ENTRY_LOCKED);
  }
  const submitted = budgetEntryFormSchema.parse(input);
  if (submitted.version === undefined) {
    throw new OperationError("invalid", STALE_FORM_MESSAGE);
  }

  // An approved entry may only receive what was actually spent.
  const values = rights.actualsOnly
    ? budgetEntryFormSchema.parse({
        ...toFormValues(found.entry),
        status: "incurred",
        actualAmount: submitted.actualAmount,
        occurredAt: submitted.occurredAt,
        documentUrl: submitted.documentUrl,
      })
    : submitted;
  if (!rights.statuses.includes(values.status)) {
    throw new OperationError("forbidden", STATUS_DENIED, "status");
  }
  await assertCategoryMatches(values.categoryId, values.type);

  const updatedRows = await db
    .update(budgetEntry)
    .set({
      ...entryColumns(values),
      // Only finance decides approval; a lead's save leaves it as it was.
      approvedAt: access.finance
        ? nextApprovedAt(values.status, found.entry.approvedAt, new Date())
        : undefined,
      version: sql`${budgetEntry.version} + 1`,
      updatedByMemberId: actor.permissions.memberId,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(budgetEntry.id, entryId),
        eq(budgetEntry.version, submitted.version),
      ),
    )
    .returning();
  const updated = updatedRows.at(0);
  if (updated === undefined) {
    // Changed (or deleted) since the form was opened.
    throw new OperationError("conflict", STALE_FORM_MESSAGE);
  }
  return { entry: updated, target: targetOf(found) };
}

/** `version` is the one the list showed, so a changed entry isn't deleted blindly. */
export async function deleteBudgetEntry(
  actor: Actor,
  entryId: string,
  version: number,
) {
  const found = await findBudgetEntry(entryId);
  if (found === undefined) {
    throw new OperationError("not_found", "Nie znaleziono pozycji budżetu.");
  }
  const access = targetAccess(actor, targetOf(found));
  assertCanView(access);
  if (
    !entryRights(access, found.entry.status, found.entry.approvedAt !== null)
      .canDelete
  ) {
    throw new OperationError("forbidden", ENTRY_LOCKED);
  }
  if (found.entry.version !== version) {
    throw new OperationError("conflict", STALE_FORM_MESSAGE);
  }
  // The version is part of the condition: it may have changed meanwhile.
  const deleted = await db
    .delete(budgetEntry)
    .where(and(eq(budgetEntry.id, entryId), eq(budgetEntry.version, version)))
    .returning({ id: budgetEntry.id });
  if (deleted.length === 0) {
    throw new OperationError("conflict", STALE_FORM_MESSAGE);
  }
  return found;
}

// ------------------------------------------------------------- categories

export async function createBudgetCategory(
  actor: Actor,
  input: BudgetCategoryFormValues,
) {
  assertFinanceWrite(actor);
  const values = budgetCategoryFormSchema.parse(input);
  const createdRows = await db
    .insert(budgetCategory)
    .values(values)
    .onConflictDoNothing()
    .returning();
  const created = createdRows.at(0);
  if (created === undefined) {
    throw new OperationError(
      "conflict",
      "Taka kategoria już istnieje.",
      "name",
    );
  }
  return created;
}

/** Renames only: the kind can't change under existing entries. */
export async function renameBudgetCategory(
  actor: Actor,
  categoryId: string,
  name: string,
) {
  assertFinanceWrite(actor);
  const { name: parsed } = budgetCategoryFormSchema
    .pick({ name: true })
    .parse({ name });
  const current = await db.query.budgetCategory.findFirst({
    where: eq(budgetCategory.id, categoryId),
  });
  if (current === undefined) {
    throw new OperationError("not_found", "Nie znaleziono kategorii.");
  }
  const clash = await db.query.budgetCategory.findFirst({
    where: and(
      eq(budgetCategory.type, current.type),
      eq(budgetCategory.name, parsed),
    ),
  });
  if (clash !== undefined && clash.id !== categoryId) {
    throw new OperationError(
      "conflict",
      "Taka kategoria już istnieje.",
      "name",
    );
  }
  await db
    .update(budgetCategory)
    .set({ name: parsed })
    .where(eq(budgetCategory.id, categoryId));
}

export async function deleteBudgetCategory(actor: Actor, categoryId: string) {
  assertFinanceWrite(actor);
  await db.transaction(async (tx) => {
    // Checked inside the transaction, together with the delete.
    const usedRows = await tx
      .select({ id: budgetEntry.id })
      .from(budgetEntry)
      .where(eq(budgetEntry.categoryId, categoryId))
      .limit(1);
    if (usedRows.length > 0) {
      throw new OperationError(
        "conflict",
        "Tej kategorii używają pozycje budżetu, więc nie można jej usunąć.",
      );
    }
    const deleted = await tx
      .delete(budgetCategory)
      .where(eq(budgetCategory.id, categoryId))
      .returning({ id: budgetCategory.id });
    if (deleted.length === 0) {
      throw new OperationError("not_found", "Nie znaleziono kategorii.");
    }
  });
}
