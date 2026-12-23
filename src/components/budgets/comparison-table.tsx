import Link from "next/link";

import {
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatMoney } from "@/lib/budgets/money";
import type {
  BudgetSummary,
  ProjectBudgetComparison,
} from "@/lib/budgets/queries";
import { cn } from "@/lib/utils";

const money = (grosze: number) => (
  <TableCell className="text-right whitespace-nowrap tabular-nums">
    {formatMoney(grosze)}
  </TableCell>
);

const difference = (grosze: number) => (
  <TableCell
    className={cn(
      "text-right whitespace-nowrap tabular-nums",
      grosze < 0 && "text-destructive",
    )}
  >
    {grosze > 0 ? "+" : ""}
    {formatMoney(grosze)}
  </TableCell>
);

/** Every project's budget for the year, their total, and the club's budget next to it. */
export function BudgetComparisonTable({
  projects,
  total,
  organization,
}: {
  projects: ProjectBudgetComparison[];
  total: BudgetSummary;
  organization: BudgetSummary | null;
}) {
  return (
    <div className="rounded-lg border">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Budżet</TableHead>
            <TableHead className="text-right">Planowane wpływy</TableHead>
            <TableHead className="text-right">Planowane wydatki</TableHead>
            <TableHead className="text-right">Rzeczywiste wpływy</TableHead>
            <TableHead className="text-right">Rzeczywiste wydatki</TableHead>
            <TableHead className="text-right">Różnica względem planu</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {projects.length === 0 ? (
            <TableRow>
              <TableCell
                colSpan={6}
                className="text-muted-foreground py-8 text-center whitespace-normal"
              >
                Żaden projekt nie ma pozycji budżetu w tym roku.
              </TableCell>
            </TableRow>
          ) : (
            projects.map(({ projectId, projectName, projectSlug, summary }) => (
              <TableRow key={projectId}>
                <TableCell className="font-medium whitespace-normal">
                  <Link
                    href={`/projects/${projectSlug}/budget`}
                    className="underline-offset-4 hover:underline"
                  >
                    {projectName}
                  </Link>
                </TableCell>
                {money(summary.plannedIncome)}
                {money(summary.plannedExpenses)}
                {money(summary.actualIncome)}
                {money(summary.actualExpenses)}
                {difference(summary.difference)}
              </TableRow>
            ))
          )}
        </TableBody>
        <TableFooter>
          <TableRow>
            <TableCell className="font-semibold">Razem projekty</TableCell>
            {money(total.plannedIncome)}
            {money(total.plannedExpenses)}
            {money(total.actualIncome)}
            {money(total.actualExpenses)}
            {difference(total.difference)}
          </TableRow>
          <TableRow>
            <TableCell className="font-semibold whitespace-normal">
              Budżet koła
            </TableCell>
            {organization === null ? (
              <TableCell
                colSpan={5}
                className="text-muted-foreground text-right whitespace-normal"
              >
                Koło nie ma jeszcze budżetu na ten rok.
              </TableCell>
            ) : (
              <>
                {money(organization.plannedIncome)}
                {money(organization.plannedExpenses)}
                {money(organization.actualIncome)}
                {money(organization.actualExpenses)}
                {difference(organization.difference)}
              </>
            )}
          </TableRow>
        </TableFooter>
      </Table>
    </div>
  );
}
