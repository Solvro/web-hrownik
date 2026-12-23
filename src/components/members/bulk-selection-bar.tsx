"use client";

import { X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { declineNumeric } from "@/lib/polish";
import type { MemberStatus } from "@/lib/schemas/members";
import { MEMBER_BULK_LIMIT } from "@/lib/schemas/members";

import { BulkStatusDialog } from "./bulk-status-dialog";

/** What is selected, and what can be done with it. */
export function BulkSelectionBar({
  selected,
  hidden,
  matching,
  onSelectMatching,
  onClear,
}: {
  selected: readonly { id: string; status: MemberStatus }[];
  /** Selected people the current filters don't show. */
  hidden: number;
  /** Selectable people matching the filters, not selected yet included. */
  matching: number;
  onSelectMatching: () => void;
  onClear: () => void;
}) {
  const overLimit = selected.length > MEMBER_BULK_LIMIT;
  const allMatchingSelected = selected.length - hidden >= matching;
  return (
    <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
      <p className="text-sm" role="status">
        Zaznaczono: {declineNumeric(selected.length, "osoba")}
        {hidden === 0 ? null : (
          <span className="text-muted-foreground">
            {" "}
            (w tym poza filtrami: {hidden})
          </span>
        )}
      </p>
      {allMatchingSelected ? null : (
        <Button type="button" variant="outline" onClick={onSelectMatching}>
          Zaznacz wszystkich pasujących ({matching})
        </Button>
      )}
      {selected.length === 0 ? null : (
        <Button type="button" variant="ghost" onClick={onClear}>
          <X aria-hidden="true" data-icon="inline-start" />
          Wyczyść zaznaczenie
        </Button>
      )}
      <div className="flex flex-col sm:ml-auto">
        <BulkStatusDialog
          members={selected}
          disabled={selected.length === 0 || overLimit}
          onSaved={onClear}
        />
      </div>
      {overLimit ? (
        <p className="text-destructive w-full text-sm">
          Status można zmienić naraz najwyżej {MEMBER_BULK_LIMIT} osobom. Zawęź
          wybór.
        </p>
      ) : null}
    </div>
  );
}
