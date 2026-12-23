import type { BudgetEntryFilters } from "@/lib/schemas/budgets";
import { budgetEntryFiltersSchema } from "@/lib/schemas/budgets";

type SearchParameters = Record<string, string | string[] | undefined>;

/** The list's filters from the page URL; anything unreadable falls back to the defaults. */
export function parseEntryFilters(
  parameters: SearchParameters,
): BudgetEntryFilters {
  const one = (key: string) => {
    const value = parameters[key];
    return typeof value === "string" && value !== "" ? value : undefined;
  };
  const parsed = budgetEntryFiltersSchema.safeParse({
    q: one("q") ?? "",
    type: one("type"),
    status: one("status"),
    categoryId: one("category"),
    from: one("startDate"),
    to: one("endDate"),
    sort: one("sort"),
    page: Number(one("page") ?? 1),
    pageSize: Number(one("pageSize") ?? 20),
  });
  return parsed.success ? parsed.data : budgetEntryFiltersSchema.parse({});
}

/** The year in the URL, else the current one (days are the club's, in Warsaw). */
export function parseBudgetYear(parameters: SearchParameters): number {
  const raw = parameters.year;
  const year = Number(typeof raw === "string" ? raw : Number.NaN);
  return Number.isInteger(year) && year >= 2000 && year <= 2200
    ? year
    : currentBudgetYear();
}

export function currentBudgetYear(now = new Date()): number {
  return Number(
    new Intl.DateTimeFormat("en-CA", {
      timeZone: "Europe/Warsaw",
      year: "numeric",
    }).format(now),
  );
}

/** Years to offer: those with a budget, this year and the chosen one. */
export function yearOptions(existing: number[], chosen: number): number[] {
  return [...new Set([...existing, currentBudgetYear(), chosen])].toSorted(
    (first, second) => second - first,
  );
}
