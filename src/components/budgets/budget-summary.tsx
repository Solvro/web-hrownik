import { formatMoney } from "@/lib/budgets/money";
import type { BudgetSummary } from "@/lib/budgets/queries";
import { declineNumeric } from "@/lib/polish";
import { cn } from "@/lib/utils";

function Figure({
  label,
  value,
  hint,
  tone,
}: {
  label: string;
  value: string;
  hint?: string;
  tone?: "good" | "bad";
}) {
  return (
    <div className="min-w-0 rounded-lg border p-4">
      <p className="text-muted-foreground text-sm">{label}</p>
      <p
        className={cn(
          "mt-1 text-xl font-semibold tabular-nums",
          tone === "good" && "text-green-700 dark:text-green-400",
          tone === "bad" && "text-destructive",
        )}
      >
        {value}
      </p>
      {hint === undefined ? null : (
        <p className="text-muted-foreground mt-1 text-xs">{hint}</p>
      )}
    </div>
  );
}

const signed = (grosze: number) =>
  grosze > 0 ? `+${formatMoney(grosze)}` : formatMoney(grosze);

const tone = (grosze: number) =>
  grosze === 0 ? undefined : grosze > 0 ? "good" : "bad";

/** Plan, what really happened, and what is left. Rejected entries are left out. */
export function BudgetSummaryCards({ summary }: { summary: BudgetSummary }) {
  return (
    <section aria-label="Podsumowanie budżetu" className="space-y-3">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Figure
          label="Planowane wpływy"
          value={formatMoney(summary.plannedIncome)}
        />
        <Figure
          label="Planowane wydatki"
          value={formatMoney(summary.plannedExpenses)}
        />
        <Figure
          label="Rzeczywiste wpływy"
          value={formatMoney(summary.actualIncome)}
          hint="Pozycje poniesione i rozliczone"
        />
        <Figure
          label="Rzeczywiste wydatki"
          value={formatMoney(summary.actualExpenses)}
          hint="Pozycje poniesione i rozliczone"
        />
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
        <Figure
          label="Różnica względem planu"
          value={signed(summary.difference)}
          tone={tone(summary.difference)}
          hint="Rzeczywiste saldo minus planowane saldo"
        />
        <Figure
          label="Dostępne środki"
          value={formatMoney(summary.available)}
          tone={tone(summary.available)}
          hint="Rzeczywiste saldo minus wydatki już zaakceptowane, ale jeszcze nieponiesione"
        />
        <Figure
          label="Nierozliczone pozycje"
          value={declineNumeric(summary.unsettledCount, "pozycja")}
          hint="Poniesione, ale jeszcze nierozliczone"
        />
      </div>
    </section>
  );
}
