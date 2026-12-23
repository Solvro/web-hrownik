import { Plus } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";

import { BudgetSummaryCards } from "@/components/budgets/budget-summary";
import { BudgetEntriesBrowser } from "@/components/budgets/entries-browser";
import { PageNavigation } from "@/components/page-navigation";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@/components/ui/empty";
import { db } from "@/db";
import { parseEntryFilters } from "@/lib/budgets/filters";
import { withRights } from "@/lib/budgets/list-items";
import { FINANCE_VIEW_DENIED } from "@/lib/budgets/messages";
import { loadProjectBudget } from "@/lib/budgets/operations";
import { readOrRefuse } from "@/lib/budgets/page-guard";
import { requireCurrentActor } from "@/lib/current-actor";

export default async function ProjectBudgetPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { id: slug } = await params;
  const parameters = await searchParams;
  const projectRow = await db.query.project.findFirst({
    columns: { id: true, name: true, slug: true },
    where: (row, { eq }) => eq(row.slug, slug),
  });
  if (projectRow === undefined) {
    notFound();
  }
  const actor = await requireCurrentActor();
  const view = await readOrRefuse(async () =>
    loadProjectBudget(actor, projectRow.id, parseEntryFilters(parameters)),
  );
  if (view === null) {
    // Same answer as for a project that doesn't exist: no hints for outsiders.
    return <p className="text-muted-foreground">{FINANCE_VIEW_DENIED}</p>;
  }
  const { access, budget, entries, categories } = view;
  const canAdd = access.finance || access.lead;

  return (
    <div className="space-y-6">
      <PageNavigation
        items={[
          { href: "/projects", label: "Projekty" },
          { href: `/projects/${projectRow.slug}`, label: projectRow.name },
          { href: `/projects/${projectRow.slug}/budget`, label: "Budżet" },
        ]}
      />
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <h1 className="text-2xl font-semibold break-words">
          Budżet: {projectRow.name}
        </h1>
        {canAdd ? (
          <Button asChild>
            <Link href={`/projects/${projectRow.slug}/budget/new`}>
              <Plus aria-hidden="true" data-icon="inline-start" />
              Dodaj pozycję
            </Link>
          </Button>
        ) : null}
      </div>

      {budget === undefined ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyTitle>Ten projekt nie ma jeszcze budżetu</EmptyTitle>
            <EmptyDescription>
              Budżet powstaje razem z pierwszą pozycją: planowanym wydatkiem
              albo wpływem.
            </EmptyDescription>
          </EmptyHeader>
          {canAdd ? (
            <EmptyContent>
              <Button asChild>
                <Link href={`/projects/${projectRow.slug}/budget/new`}>
                  <Plus aria-hidden="true" data-icon="inline-start" />
                  Dodaj pierwszą pozycję
                </Link>
              </Button>
            </EmptyContent>
          ) : null}
        </Empty>
      ) : (
        <>
          <BudgetSummaryCards summary={view.summary} />
          <BudgetEntriesBrowser
            target={{ scope: "project", projectId: projectRow.id }}
            entries={withRights(entries.rows, access)}
            total={entries.total}
            page={entries.page}
            filters={view.filters}
            categories={categories}
            fileName={`budzet-${projectRow.slug}`}
          />
        </>
      )}
    </div>
  );
}
