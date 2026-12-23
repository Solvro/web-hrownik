import type { BudgetEntryFormValues } from "@/lib/schemas/budgets";

export const emptyEntryValues: BudgetEntryFormValues = {
  type: "expense",
  categoryId: "",
  status: "planned",
  title: "",
  description: "",
  plannedAmount: "",
  actualAmount: "",
  plannedAt: "",
  occurredAt: "",
  documentUrl: "",
};
