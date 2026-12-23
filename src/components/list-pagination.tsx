import { ChevronLeft, ChevronRight } from "lucide-react";

import { Button } from "@/components/ui/button";
import type { PolishNoun } from "@/lib/polish";
import { declineNumeric } from "@/lib/polish";

export function ListPagination({
  currentPage,
  pageCount,
  pageSize,
  total,
  noun,
  onPageChange,
}: {
  currentPage: number;
  pageCount: number;
  pageSize: number;
  total: number;
  noun: PolishNoun;
  onPageChange: (page: number) => void;
}) {
  return (
    <div className="text-muted-foreground flex flex-wrap items-center justify-between gap-2 text-sm">
      <span role="status">
        {pageCount === 1
          ? declineNumeric(total, noun)
          : `Wyniki ${(currentPage - 1) * pageSize + 1}–${Math.min(currentPage * pageSize, total)} z ${declineNumeric(total, noun, true)}`}
      </span>
      {pageCount > 1 ? (
        <nav aria-label="Strony wyników" className="flex items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={currentPage <= 1}
            onClick={() => {
              onPageChange(currentPage - 1);
            }}
          >
            <ChevronLeft data-icon="inline-start" />
            <span className="sr-only sm:not-sr-only">Poprzednia strona</span>
          </Button>
          <span className="whitespace-nowrap">
            Strona {currentPage} z {pageCount}
          </span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={currentPage >= pageCount}
            onClick={() => {
              onPageChange(currentPage + 1);
            }}
          >
            <span className="sr-only sm:not-sr-only">Następna strona</span>
            <ChevronRight data-icon="inline-end" />
          </Button>
        </nav>
      ) : null}
    </div>
  );
}
