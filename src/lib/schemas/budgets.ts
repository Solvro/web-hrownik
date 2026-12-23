import * as z from "zod";

import { parseMoney } from "@/lib/budgets/money";
import {
  budgetEntryStatuses,
  budgetEntryTypes,
  statusNeedsActuals,
} from "@/lib/budgets/rules";
import { optionalFormDateSchema } from "@/lib/schemas/dates";

const amountFieldSchema = z
  .string()
  .trim()
  .refine(
    (value) => value === "" || (parseMoney(value) ?? 0) > 0,
    "Podaj kwotę większą od zera, np. 1 234,56",
  );

const httpsUrlSchema = z
  .string()
  .trim()
  .max(2000)
  .refine((value) => {
    if (value === "") {
      return true;
    }
    try {
      return new URL(value).protocol === "https:";
    } catch {
      return false;
    }
  }, "Podaj adres zaczynający się od https://");

export const budgetEntryFormSchema = z
  .object({
    type: z.enum(budgetEntryTypes),
    categoryId: z.string().trim().min(1, "Wybierz kategorię"),
    status: z.enum(budgetEntryStatuses),
    title: z.string().trim().min(2, "Podaj tytuł pozycji").max(160),
    description: z.string().trim().max(1000).optional().or(z.literal("")),
    plannedAmount: amountFieldSchema,
    actualAmount: amountFieldSchema,
    plannedAt: optionalFormDateSchema,
    occurredAt: optionalFormDateSchema,
    documentUrl: httpsUrlSchema,
    /** Edit form only: the version of the entry the form was opened with. */
    version: z.int().positive().optional(),
  })
  .superRefine((values, context) => {
    const missing = (path: string, message: string) => {
      context.addIssue({ code: "custom", path: [path], message });
    };
    if (statusNeedsActuals(values.status)) {
      if (values.actualAmount === "") {
        missing("actualAmount", "Podaj rzeczywistą kwotę");
      }
      if ((values.occurredAt ?? "") === "") {
        missing("occurredAt", "Podaj datę, kiedy to się wydarzyło");
      }
    } else if (values.plannedAmount === "") {
      missing("plannedAmount", "Podaj planowaną kwotę");
    }
    // The actual day is hidden for a plan, so it can't stand in for the planned one.
    if ((values.plannedAt ?? "") === "" && !statusNeedsActuals(values.status)) {
      missing("plannedAt", "Podaj planowaną datę");
    }
  });

export type BudgetEntryFormValues = z.infer<typeof budgetEntryFormSchema>;

export const budgetCategoryFormSchema = z.object({
  name: z.string().trim().min(2, "Podaj nazwę kategorii").max(80),
  type: z.enum(budgetEntryTypes),
});

export type BudgetCategoryFormValues = z.infer<typeof budgetCategoryFormSchema>;

export const budgetYearSchema = z.int().min(2000).max(2200);

/** Where a new entry goes: a project's budget or a year of the club's. */
export const budgetTargetSchema = z.discriminatedUnion("scope", [
  z.object({
    scope: z.literal("project"),
    projectId: z.string().trim().min(1),
  }),
  z.object({ scope: z.literal("organization"), year: budgetYearSchema }),
]);

export type BudgetTarget = z.infer<typeof budgetTargetSchema>;

export const budgetEntryFiltersSchema = z.object({
  q: z.string().trim().max(200).default(""),
  type: z.enum(budgetEntryTypes).optional(),
  status: z.enum(budgetEntryStatuses).optional(),
  categoryId: z.string().trim().min(1).optional(),
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
  sort: z
    .enum(["date-desc", "date-asc", "amount-desc", "amount-asc", "title-asc"])
    .default("date-desc"),
  page: z.int().min(1).default(1),
  pageSize: z.int().min(5).max(100).default(20),
});

export type BudgetEntryFilters = z.infer<typeof budgetEntryFiltersSchema>;
