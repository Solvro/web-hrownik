import { eq } from "drizzle-orm";

import { BudgetEntryForm } from "@/components/budgets/entry-form";
import { PageNavigation } from "@/components/page-navigation";
import { db } from "@/db";
import { project } from "@/db/schema/projects";
import { ENTRY_LOCKED, FINANCE_VIEW_DENIED } from "@/lib/budgets/messages";
import { formatMoneyInput } from "@/lib/budgets/money";
import { loadBudgetEntry } from "@/lib/budgets/operations";
import { readOrRefuse } from "@/lib/budgets/page-guard";
import { requireCurrentActor } from "@/lib/current-actor";

export default async function EditBudgetEntryPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const actor = await requireCurrentActor();
  const view = await readOrRefuse(async () => loadBudgetEntry(actor, id));
  if (view === null) {
    return <p className="text-muted-foreground">{FINANCE_VIEW_DENIED}</p>;
  }
  const { entry, target, rights, categories } = view;
  if (!rights.canEdit) {
    return <p className="text-muted-foreground">{ENTRY_LOCKED}</p>;
  }

  const owner =
    target.scope === "project"
      ? await db.query.project.findFirst({
          columns: { name: true, slug: true },
          where: eq(project.id, target.projectId),
        })
      : undefined;
  const budgetHref =
    owner === undefined
      ? `/budget?year=${view.fiscalYear ?? ""}`
      : `/projects/${owner.slug}/budget`;
  const crumbs =
    owner === undefined
      ? [{ href: "/budget", label: "Budżet" }]
      : [
          { href: "/projects", label: "Projekty" },
          { href: `/projects/${owner.slug}`, label: owner.name },
          { href: budgetHref, label: "Budżet" },
        ];

  return (
    <div className="space-y-6">
      <PageNavigation
        items={[
          ...crumbs,
          { href: `/budget/entries/${id}/edit`, label: "Edycja pozycji" },
        ]}
      />
      <h1 className="text-2xl font-semibold break-words">
        Edytuj: {entry.title}
      </h1>
      <BudgetEntryForm
        mode="edit"
        target={target}
        entryId={id}
        categories={categories}
        statuses={rights.statuses}
        actualsOnly={rights.actualsOnly}
        approvedAt={entry.approvedAt}
        cancelHref={budgetHref}
        defaultValues={{
          type: entry.type,
          categoryId: entry.categoryId,
          status: rights.actualsOnly ? "incurred" : entry.status,
          title: entry.title,
          description: entry.description ?? "",
          plannedAmount:
            entry.plannedAmount === null
              ? ""
              : formatMoneyInput(entry.plannedAmount),
          actualAmount:
            entry.actualAmount === null
              ? ""
              : formatMoneyInput(entry.actualAmount),
          plannedAt: entry.plannedAt ?? "",
          occurredAt: entry.occurredAt ?? "",
          documentUrl: entry.documentUrl ?? "",
          version: entry.version,
        }}
      />
    </div>
  );
}
