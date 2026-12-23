import { Badge } from "@/components/ui/badge";
import type { BudgetEntryStatus } from "@/lib/budgets/rules";
import { entryStatusLabels } from "@/lib/budgets/rules";
import { cn } from "@/lib/utils";

const className: Record<BudgetEntryStatus, string> = {
  planned:
    "border-yellow-200 bg-yellow-50 text-yellow-800 dark:border-yellow-900/60 dark:bg-yellow-950/30 dark:text-yellow-300",
  approved:
    "border-blue-200 bg-blue-50 text-blue-700 dark:border-blue-900/60 dark:bg-blue-950/30 dark:text-blue-300",
  incurred:
    "border-orange-200 bg-orange-50 text-orange-700 dark:border-orange-900/60 dark:bg-orange-950/30 dark:text-orange-300",
  settled:
    "border-green-200 bg-green-50 text-green-700 dark:border-green-900/60 dark:bg-green-950/30 dark:text-green-300",
  rejected:
    "border-red-200 bg-red-50 text-red-700 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-300",
};

export function EntryStatusBadge({ status }: { status: BudgetEntryStatus }) {
  return (
    <Badge variant="outline" className={cn(className[status])}>
      {entryStatusLabels[status]}
    </Badge>
  );
}
