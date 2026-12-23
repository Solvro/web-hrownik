"use client";

import { Download, ExternalLink, Pencil } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";

import { deleteBudgetEntry, exportBudgetEntriesCsv } from "@/actions/budgets";
import { EntryStatusBadge } from "@/components/budgets/entry-status-badge";
import { DeleteButton } from "@/components/delete-button";
import { ListFilters } from "@/components/list-filters";
import { ListPagination } from "@/components/list-pagination";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatMoney } from "@/lib/budgets/money";
import type { BudgetEntryStatus, BudgetEntryType } from "@/lib/budgets/rules";
import {
  budgetEntryStatuses,
  entryStatusLabels,
  entryTypeLabels,
} from "@/lib/budgets/rules";
import type { BudgetEntryFilters, BudgetTarget } from "@/lib/schemas/budgets";
import { showActionError } from "@/lib/show-action-error";
import { cn } from "@/lib/utils";

export interface BudgetEntryListItem {
  id: string;
  type: BudgetEntryType;
  status: BudgetEntryStatus;
  title: string;
  description: string | null;
  plannedAmount: number | null;
  actualAmount: number | null;
  plannedAt: string | null;
  occurredAt: string | null;
  documentUrl: string | null;
  approvedAt: Date | null;
  version: number;
  categoryName: string;
  canEdit: boolean;
  canDelete: boolean;
}

const all = "all";
const pageSizes = [10, 20, 50] as const;

const sortOptions = [
  { value: "date-desc", label: "data: od najnowszej" },
  { value: "date-asc", label: "data: od najstarszej" },
  { value: "amount-desc", label: "kwota: od największej" },
  { value: "amount-asc", label: "kwota: od najmniejszej" },
  { value: "title-asc", label: "tytuł A-Z" },
];

const formatDay = (day: string | null) =>
  day === null ? "—" : new Date(`${day}T12:00:00`).toLocaleDateString("pl-PL");

/** Where the filters are kept: the URL, so a list can be shared and survives a refresh. */
function useUrlFilters() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParameters = useSearchParams();
  return (updates: Record<string, string | number>) => {
    const parameters = new URLSearchParams(searchParameters.toString());
    for (const [key, value] of Object.entries(updates)) {
      const text = String(value);
      const isDefault =
        text === "" ||
        text === all ||
        (key === "sort" && text === "date-desc") ||
        (key === "page" && text === "1") ||
        (key === "pageSize" && text === "20");
      if (isDefault) {
        parameters.delete(key);
      } else {
        parameters.set(key, text);
      }
    }
    router.replace(
      parameters.size === 0 ? pathname : `${pathname}?${parameters.toString()}`,
      { scroll: false },
    );
  };
}

function EntryMeta({ entry }: { entry: BudgetEntryListItem }) {
  return (
    <>
      {entry.approvedAt === null ? null : (
        <p className="text-muted-foreground text-xs">
          Zaakceptowano {entry.approvedAt.toLocaleDateString("pl-PL")}
        </p>
      )}
      <p
        className={cn(
          "text-xs",
          entry.type === "income"
            ? "text-green-700 dark:text-green-400"
            : "text-muted-foreground",
        )}
      >
        {entryTypeLabels[entry.type]} · {entry.categoryName}
      </p>
      {entry.description === null ? null : (
        <p className="text-muted-foreground mt-1 line-clamp-2 text-xs wrap-break-word">
          {entry.description}
        </p>
      )}
      {entry.documentUrl === null ? null : (
        <a
          href={entry.documentUrl}
          target="_blank"
          rel="noreferrer noopener"
          className="text-primary mt-1 inline-flex items-center gap-1 text-xs underline-offset-4 hover:underline"
        >
          <ExternalLink className="size-3" aria-hidden="true" />
          Dokument
        </a>
      )}
    </>
  );
}

function EntryActions({ entry }: { entry: BudgetEntryListItem }) {
  return (
    <div className="flex justify-end gap-2">
      {entry.canEdit ? (
        <Button asChild variant="outline" size="sm">
          <Link
            href={`/budget/entries/${entry.id}/edit`}
            aria-label={`Edytuj pozycję: ${entry.title}`}
          >
            <Pencil aria-hidden="true" data-icon="inline-start" />
            Edytuj
          </Link>
        </Button>
      ) : null}
      {entry.canDelete ? (
        <DeleteButton
          size="sm"
          ariaLabel={`Usuń pozycję: ${entry.title}`}
          hasAccessProviders={false}
          action={async () => deleteBudgetEntry(entry.id, entry.version)}
          confirmMessage={`Na pewno usunąć pozycję "${entry.title}"? Tej operacji nie można cofnąć.`}
        >
          Usuń
        </DeleteButton>
      ) : null}
    </div>
  );
}

export function BudgetEntriesBrowser({
  target,
  entries,
  total,
  page,
  filters,
  categories,
  fileName,
}: {
  target: BudgetTarget;
  entries: BudgetEntryListItem[];
  total: number;
  page: number;
  filters: BudgetEntryFilters;
  categories: { id: string; name: string; type: BudgetEntryType }[];
  fileName: string;
}) {
  const updateUrl = useUrlFilters();
  const [query, setQuery] = useState(filters.q);
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    if (query === filters.q) {
      return;
    }
    const timer = setTimeout(() => {
      updateUrl({ q: query, page: 1 });
    }, 300);
    return () => {
      clearTimeout(timer);
    };
    // The URL updater changes on every render and must not restart the timer.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, filters.q]);

  const pageCount = Math.max(1, Math.ceil(total / filters.pageSize));
  const hasFilters =
    filters.q !== "" ||
    filters.type !== undefined ||
    filters.status !== undefined ||
    filters.categoryId !== undefined ||
    filters.from !== undefined ||
    filters.to !== undefined;

  async function exportCsv() {
    setExporting(true);
    try {
      const csv = await exportBudgetEntriesCsv(target, {
        q: filters.q,
        type: filters.type,
        status: filters.status,
        categoryId: filters.categoryId,
        from: filters.from,
        to: filters.to,
        sort: filters.sort,
      });
      const url = URL.createObjectURL(
        new Blob([csv], { type: "text/csv;charset=utf-8" }),
      );
      const link = document.createElement("a");
      link.href = url;
      link.download = `${fileName}.csv`;
      link.click();
      URL.revokeObjectURL(url);
    } catch (error) {
      showActionError(error);
    } finally {
      setExporting(false);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <ListFilters
        query={query}
        onQueryChange={setQuery}
        queryPlaceholder="Szukaj: tytuł, opis, kategoria…"
        pageSizeControl={
          <Select
            value={String(filters.pageSize)}
            onValueChange={(value) => {
              updateUrl({ pageSize: value, page: 1 });
            }}
          >
            <SelectTrigger
              aria-label="Liczba wyników na stronę"
              className="w-full sm:w-auto"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {pageSizes.map((size) => (
                <SelectItem key={size} value={String(size)}>
                  {size} / stronę
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        }
        selects={[
          {
            value: filters.sort,
            onValueChange: (value) => {
              updateUrl({ sort: value });
            },
            placeholder: "Sortowanie",
            kind: "sort",
            options: sortOptions,
          },
          {
            value: filters.type ?? all,
            onValueChange: (value) => {
              updateUrl({ type: value, category: all, page: 1 });
            },
            placeholder: "Rodzaj",
            options: [
              { value: all, label: "Wpływy i wydatki" },
              { value: "income", label: "Tylko wpływy" },
              { value: "expense", label: "Tylko wydatki" },
            ],
          },
          {
            value: filters.status ?? all,
            onValueChange: (value) => {
              updateUrl({ status: value, page: 1 });
            },
            placeholder: "Status",
            options: [
              { value: all, label: "Wszystkie statusy" },
              ...budgetEntryStatuses.map((value) => ({
                value,
                label: entryStatusLabels[value],
              })),
            ],
          },
          {
            value: filters.categoryId ?? all,
            onValueChange: (value) => {
              updateUrl({ category: value, page: 1 });
            },
            placeholder: "Kategoria",
            options: [
              { value: all, label: "Wszystkie kategorie" },
              ...categories
                .filter(
                  (category) =>
                    filters.type === undefined ||
                    category.type === filters.type,
                )
                .map((category) => ({
                  value: category.id,
                  label: category.name,
                })),
            ],
          },
        ]}
      >
        <div className="flex items-center gap-2 *:flex-1 sm:*:w-40 sm:*:flex-none">
          <Input
            type="date"
            aria-label="Data od"
            value={filters.from ?? ""}
            onChange={(event) => {
              updateUrl({ startDate: event.target.value, page: 1 });
            }}
          />
          <Input
            type="date"
            aria-label="Data do"
            value={filters.to ?? ""}
            onChange={(event) => {
              updateUrl({ endDate: event.target.value, page: 1 });
            }}
          />
        </div>
        <Button
          type="button"
          variant="outline"
          disabled={exporting || total === 0}
          onClick={() => void exportCsv()}
        >
          <Download aria-hidden="true" data-icon="inline-start" />
          {exporting ? "Przygotowuję…" : "Pobierz CSV"}
        </Button>
      </ListFilters>

      {entries.length === 0 ? (
        <p className="text-muted-foreground rounded-lg border border-dashed p-8 text-center text-sm">
          {hasFilters
            ? "Żadna pozycja nie pasuje do wybranych filtrów."
            : "Nie ma jeszcze żadnych pozycji."}
        </p>
      ) : (
        <>
          <div className="hidden rounded-lg border md:block">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Data</TableHead>
                  <TableHead>Pozycja</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Plan</TableHead>
                  <TableHead className="text-right">Rzeczywiście</TableHead>
                  <TableHead className="w-0">
                    <span className="sr-only">Akcje</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {entries.map((entry) => (
                  <TableRow key={entry.id}>
                    <TableCell className="align-top whitespace-nowrap">
                      {formatDay(entry.occurredAt ?? entry.plannedAt)}
                    </TableCell>
                    <TableCell className="max-w-80 min-w-48 align-top whitespace-normal">
                      <p className="font-medium wrap-break-word">
                        {entry.title}
                      </p>
                      <EntryMeta entry={entry} />
                    </TableCell>
                    <TableCell className="align-top">
                      <EntryStatusBadge status={entry.status} />
                    </TableCell>
                    <TableCell className="text-right align-top whitespace-nowrap tabular-nums">
                      {entry.plannedAmount === null
                        ? "—"
                        : formatMoney(entry.plannedAmount)}
                    </TableCell>
                    <TableCell className="text-right align-top whitespace-nowrap tabular-nums">
                      {entry.actualAmount === null
                        ? "—"
                        : formatMoney(entry.actualAmount)}
                    </TableCell>
                    <TableCell className="align-top">
                      <EntryActions entry={entry} />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          <ul className="flex flex-col gap-3 md:hidden">
            {entries.map((entry) => (
              <li key={entry.id} className="rounded-lg border p-4">
                <div className="flex items-start justify-between gap-2">
                  <p className="min-w-0 font-medium wrap-break-word">
                    {entry.title}
                  </p>
                  <EntryStatusBadge status={entry.status} />
                </div>
                <EntryMeta entry={entry} />
                <dl className="mt-3 grid grid-cols-3 gap-2 text-sm">
                  <div>
                    <dt className="text-muted-foreground text-xs">Data</dt>
                    <dd>{formatDay(entry.occurredAt ?? entry.plannedAt)}</dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground text-xs">Plan</dt>
                    <dd className="tabular-nums">
                      {entry.plannedAmount === null
                        ? "—"
                        : formatMoney(entry.plannedAmount)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground text-xs">
                      Rzeczywiście
                    </dt>
                    <dd className="tabular-nums">
                      {entry.actualAmount === null
                        ? "—"
                        : formatMoney(entry.actualAmount)}
                    </dd>
                  </div>
                </dl>
                {entry.canEdit || entry.canDelete ? (
                  <div className="mt-3">
                    <EntryActions entry={entry} />
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        </>
      )}

      {total > 0 ? (
        <ListPagination
          currentPage={page}
          pageCount={pageCount}
          pageSize={filters.pageSize}
          total={total}
          noun="pozycja"
          onPageChange={(next) => {
            updateUrl({ page: next });
          }}
        />
      ) : null}
    </div>
  );
}
