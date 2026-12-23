import { toCsv } from "@/lib/csv";

import { formatMoneyInput } from "./money";
import { entryStatusLabels, entryTypeLabels } from "./rules";
import type { BudgetEntryStatus, BudgetEntryType } from "./rules";

interface ExportRow {
  type: BudgetEntryType;
  status: BudgetEntryStatus;
  categoryName: string;
  title: string;
  description: string | null;
  plannedAmount: number | null;
  actualAmount: number | null;
  plannedAt: string | null;
  occurredAt: string | null;
  documentUrl: string | null;
}

const amount = (grosze: number | null) =>
  grosze === null ? "" : formatMoneyInput(grosze);

/**
 * Semicolon-separated with a byte order mark, which is what Polish
 * spreadsheets open correctly. Text can't start a formula (see `toCsv`).
 */
export function entriesToCsv(rows: ExportRow[]): string {
  const table = [
    [
      "Rodzaj",
      "Status",
      "Kategoria",
      "Tytuł",
      "Opis",
      "Kwota planowana (zł)",
      "Kwota rzeczywista (zł)",
      "Data planowana",
      "Data realizacji",
      "Dokument",
    ],
    ...rows.map((row) => [
      entryTypeLabels[row.type],
      entryStatusLabels[row.status],
      row.categoryName,
      row.title,
      row.description ?? "",
      amount(row.plannedAmount),
      amount(row.actualAmount),
      row.plannedAt ?? "",
      row.occurredAt ?? "",
      row.documentUrl ?? "",
    ]),
  ];
  return `\uFEFF${toCsv(table, ";")}\r\n`;
}
