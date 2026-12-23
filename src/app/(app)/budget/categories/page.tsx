import { BudgetCategoryManager } from "@/components/budgets/category-manager";
import { FINANCE_WRITE_DENIED } from "@/lib/budgets/messages";
import { listBudgetCategoriesFor } from "@/lib/budgets/operations";
import { readOrRefuse } from "@/lib/budgets/page-guard";
import { requireCurrentActor } from "@/lib/current-actor";

export default async function BudgetCategoriesPage() {
  const actor = await requireCurrentActor();
  const categories = await readOrRefuse(async () =>
    listBudgetCategoriesFor(actor),
  );
  if (categories === null) {
    return <p className="text-muted-foreground">{FINANCE_WRITE_DENIED}</p>;
  }

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold">Kategorie budżetu</h1>
      <p className="text-muted-foreground max-w-2xl text-sm">
        Kategorie opisują, na co idą pieniądze i skąd wpływają. Kategorii,
        której używa choć jedna pozycja, nie można usunąć.
      </p>
      <BudgetCategoryManager categories={categories} />
    </div>
  );
}
