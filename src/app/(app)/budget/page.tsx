import { FolderKanban, Plus, Tags } from "lucide-react";
import Link from "next/link";

import { BudgetSummaryCards } from "@/components/budgets/budget-summary";
import { CreateBudgetButton } from "@/components/budgets/create-budget-button";
import { BudgetEntriesBrowser } from "@/components/budgets/entries-browser";
import { YearSelect } from "@/components/budgets/year-select";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@/components/ui/empty";
import {
  parseBudgetYear,
  parseEntryFilters,
  yearOptions,
} from "@/lib/budgets/filters";
import { withRights } from "@/lib/budgets/list-items";
import { FINANCE_VIEW_DENIED } from "@/lib/budgets/messages";
import { loadOrganizationBudget } from "@/lib/budgets/operations";
import { readOrRefuse } from "@/lib/budgets/page-guard";
import { requireCurrentActor } from "@/lib/current-actor";

export default async function BudgetPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const parameters = await searchParams;
  const year = parseBudgetYear(parameters);
  const actor = await requireCurrentActor();
  const view = await readOrRefuse(async () =>
    loadOrganizationBudget(actor, year, parseEntryFilters(parameters)),
  );
  if (view === null) {
    return <p className="text-muted-foreground">{FINANCE_VIEW_DENIED}</p>;
  }
  const { access, budget, entries, categories } = view;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <h1 className="text-2xl font-semibold">Budżet koła {year}</h1>
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <YearSelect years={yearOptions(view.years, year)} value={year} />
          <Button asChild variant="outline">
            <Link href={`/budget/projects?year=${year}`}>
              <FolderKanban aria-hidden="true" data-icon="inline-start" />
              Budżety projektów
            </Link>
          </Button>
          {access.finance ? (
            <>
              <Button asChild variant="outline">
                <Link href="/budget/categories">
                  <Tags aria-hidden="true" data-icon="inline-start" />
                  Kategorie
                </Link>
              </Button>
              <Button asChild>
                <Link href={`/budget/new?year=${year}`}>
                  <Plus aria-hidden="true" data-icon="inline-start" />
                  Dodaj pozycję
                </Link>
              </Button>
            </>
          ) : null}
        </div>
      </div>

      {budget === undefined ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyTitle>Brak budżetu na rok {year}</EmptyTitle>
            <EmptyDescription>
              {access.finance
                ? "Utwórz go, żeby zacząć planować wpływy i wydatki koła."
                : "Zarząd albo osoba od finansów jeszcze go nie utworzyła."}
            </EmptyDescription>
          </EmptyHeader>
          {access.finance ? (
            <EmptyContent>
              <CreateBudgetButton year={year} />
            </EmptyContent>
          ) : null}
        </Empty>
      ) : (
        <>
          <BudgetSummaryCards summary={view.summary} />
          <BudgetEntriesBrowser
            target={{ scope: "organization", year }}
            entries={withRights(entries.rows, access)}
            total={entries.total}
            page={entries.page}
            filters={view.filters}
            categories={categories}
            fileName={`budzet-kola-${year}`}
          />
        </>
      )}
    </div>
  );
}
