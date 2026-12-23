import { Wallet } from "lucide-react";
import Link from "next/link";

import { BudgetComparisonTable } from "@/components/budgets/comparison-table";
import { YearSelect } from "@/components/budgets/year-select";
import { Button } from "@/components/ui/button";
import { parseBudgetYear, yearOptions } from "@/lib/budgets/filters";
import { FINANCE_VIEW_DENIED } from "@/lib/budgets/messages";
import { loadBudgetComparison } from "@/lib/budgets/operations";
import { readOrRefuse } from "@/lib/budgets/page-guard";
import { requireCurrentActor } from "@/lib/current-actor";

export default async function ProjectBudgetsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const year = parseBudgetYear(await searchParams);
  const actor = await requireCurrentActor();
  const view = await readOrRefuse(async () =>
    loadBudgetComparison(actor, year),
  );
  if (view === null) {
    return <p className="text-muted-foreground">{FINANCE_VIEW_DENIED}</p>;
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <h1 className="text-2xl font-semibold">Budżety projektów {year}</h1>
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <YearSelect years={yearOptions(view.years, year)} value={year} />
          <Button asChild variant="outline">
            <Link href={`/budget?year=${year}`}>
              <Wallet aria-hidden="true" data-icon="inline-start" />
              Budżet koła
            </Link>
          </Button>
        </div>
      </div>
      <p className="text-muted-foreground text-sm">
        Pozycja liczy się do roku, w którym się wydarzyła, a jeśli jeszcze nie —
        do roku, na który ją zaplanowano. Odrzucone pozycje nie są liczone.
      </p>
      <BudgetComparisonTable
        projects={view.projects}
        total={view.total}
        organization={view.organization}
      />
    </div>
  );
}
