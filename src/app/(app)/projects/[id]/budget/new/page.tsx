import { notFound } from "next/navigation";

import { BudgetEntryForm } from "@/components/budgets/entry-form";
import { PageNavigation } from "@/components/page-navigation";
import { db } from "@/db";
import { projectBudgetAccess } from "@/lib/budgets/access";
import { emptyEntryValues } from "@/lib/budgets/defaults";
import { FINANCE_WRITE_DENIED } from "@/lib/budgets/messages";
import { listBudgetCategories } from "@/lib/budgets/queries";
import { creatableStatuses } from "@/lib/budgets/rules";
import { requireCurrentActor } from "@/lib/current-actor";

export default async function NewProjectBudgetEntryPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id: slug } = await params;
  const projectRow = await db.query.project.findFirst({
    columns: { id: true, name: true, slug: true },
    where: (row, { eq }) => eq(row.slug, slug),
  });
  if (projectRow === undefined) {
    notFound();
  }
  const actor = await requireCurrentActor();
  const access = projectBudgetAccess(actor.permissions, projectRow.id);
  const statuses = creatableStatuses(access);
  if (!access.canView || statuses.length === 0) {
    return <p className="text-muted-foreground">{FINANCE_WRITE_DENIED}</p>;
  }
  const budgetHref = `/projects/${projectRow.slug}/budget`;

  return (
    <div className="space-y-6">
      <PageNavigation
        items={[
          { href: "/projects", label: "Projekty" },
          { href: `/projects/${projectRow.slug}`, label: projectRow.name },
          { href: budgetHref, label: "Budżet" },
          { href: `${budgetHref}/new`, label: "Nowa pozycja" },
        ]}
      />
      <h1 className="text-2xl font-semibold break-words">
        Nowa pozycja budżetu: {projectRow.name}
      </h1>
      <BudgetEntryForm
        mode="create"
        target={{ scope: "project", projectId: projectRow.id }}
        categories={await listBudgetCategories()}
        statuses={statuses}
        actualsOnly={false}
        defaultValues={emptyEntryValues}
        cancelHref={budgetHref}
      />
    </div>
  );
}
