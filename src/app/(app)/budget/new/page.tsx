import { BudgetEntryForm } from "@/components/budgets/entry-form";
import { organizationBudgetAccess } from "@/lib/budgets/access";
import { emptyEntryValues } from "@/lib/budgets/defaults";
import { parseBudgetYear } from "@/lib/budgets/filters";
import { FINANCE_WRITE_DENIED } from "@/lib/budgets/messages";
import { listBudgetCategoriesFor } from "@/lib/budgets/operations";
import { readOrRefuse } from "@/lib/budgets/page-guard";
import { creatableStatuses } from "@/lib/budgets/rules";
import { requireCurrentActor } from "@/lib/current-actor";

export default async function NewBudgetEntryPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const year = parseBudgetYear(await searchParams);
  const actor = await requireCurrentActor();
  const categories = await readOrRefuse(async () =>
    listBudgetCategoriesFor(actor),
  );
  if (categories === null) {
    return <p className="text-muted-foreground">{FINANCE_WRITE_DENIED}</p>;
  }

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold">
        Nowa pozycja budżetu koła {year}
      </h1>
      <BudgetEntryForm
        mode="create"
        target={{ scope: "organization", year }}
        categories={categories}
        statuses={creatableStatuses(
          organizationBudgetAccess(actor.permissions),
        )}
        actualsOnly={false}
        defaultValues={emptyEntryValues}
        cancelHref={`/budget?year=${year}`}
      />
    </div>
  );
}
