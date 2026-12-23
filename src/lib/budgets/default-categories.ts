import type { BudgetEntryType } from "./rules";

/** Seeded once (and by the migration); the finance team manages them after that. */
export const defaultBudgetCategories: {
  type: BudgetEntryType;
  name: string;
}[] = [
  { type: "income", name: "Granty" },
  { type: "income", name: "Sponsorzy" },
  { type: "income", name: "Środki uczelniane" },
  { type: "income", name: "Zwroty" },
  { type: "income", name: "Inne wpływy" },
  { type: "expense", name: "Infrastruktura" },
  { type: "expense", name: "Wydarzenia" },
  { type: "expense", name: "Materiały" },
  { type: "expense", name: "Delegacje" },
  { type: "expense", name: "Merch" },
  { type: "expense", name: "Inne wydatki" },
];
