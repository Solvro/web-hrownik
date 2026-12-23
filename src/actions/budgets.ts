"use server";

import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { db } from "@/db";
import { project } from "@/db/schema/projects";
import { entriesToCsv } from "@/lib/budgets/export";
import {
  createOrganizationBudget as createBudgetOperation,
  createBudgetCategory as createCategoryOperation,
  createBudgetEntry as createEntryOperation,
  deleteBudgetCategory as deleteCategoryOperation,
  deleteBudgetEntry as deleteEntryOperation,
  loadEntriesForExport,
  renameBudgetCategory as renameCategoryOperation,
  updateBudgetEntry as updateEntryOperation,
} from "@/lib/budgets/operations";
import { requireCurrentActor } from "@/lib/current-actor";
import type {
  BudgetCategoryFormValues,
  BudgetEntryFilters,
  BudgetEntryFormValues,
  BudgetTarget,
} from "@/lib/schemas/budgets";

async function budgetPath(target: BudgetTarget): Promise<string> {
  if (target.scope === "organization") {
    return `/budget?year=${target.year}`;
  }
  const owner = await db.query.project.findFirst({
    columns: { slug: true },
    where: eq(project.id, target.projectId),
  });
  return `/projects/${owner?.slug ?? ""}/budget`;
}

function revalidateBudgets() {
  revalidatePath("/budget");
  revalidatePath("/budget/projects");
  revalidatePath("/projects/[id]/budget", "page");
}

export async function createOrganizationBudget(year: number) {
  const actor = await requireCurrentActor();
  await createBudgetOperation(actor, year);
  revalidateBudgets();
}

export async function createBudgetEntry(
  target: BudgetTarget,
  values: BudgetEntryFormValues,
) {
  const actor = await requireCurrentActor();
  await createEntryOperation(actor, target, values);
  revalidateBudgets();
  redirect(await budgetPath(target));
}

export async function updateBudgetEntry(
  entryId: string,
  values: BudgetEntryFormValues,
) {
  const actor = await requireCurrentActor();
  const { target } = await updateEntryOperation(actor, entryId, values);
  revalidateBudgets();
  redirect(await budgetPath(target));
}

export async function deleteBudgetEntry(entryId: string, version: number) {
  const actor = await requireCurrentActor();
  await deleteEntryOperation(actor, entryId, version);
  revalidateBudgets();
}

export async function exportBudgetEntriesCsv(
  target: BudgetTarget,
  filters: Partial<BudgetEntryFilters>,
): Promise<string> {
  const actor = await requireCurrentActor();
  return entriesToCsv(await loadEntriesForExport(actor, target, filters));
}

export async function createBudgetCategory(values: BudgetCategoryFormValues) {
  const actor = await requireCurrentActor();
  await createCategoryOperation(actor, values);
  revalidatePath("/budget/categories");
}

export async function renameBudgetCategory(categoryId: string, name: string) {
  const actor = await requireCurrentActor();
  await renameCategoryOperation(actor, categoryId, name);
  revalidatePath("/budget/categories");
}

export async function deleteBudgetCategory(categoryId: string) {
  const actor = await requireCurrentActor();
  await deleteCategoryOperation(actor, categoryId);
  revalidatePath("/budget/categories");
}
