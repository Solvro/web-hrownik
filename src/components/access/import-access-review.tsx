"use client";
import { ArrowLeft, Upload } from "lucide-react";
import { useId, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { ACCESS_PROVIDER_LABELS } from "@/lib/access/catalog";
import type { DescribeLabels } from "@/lib/access/describe";
import {
  BLOCKED_UNAUTHORIZED_MESSAGE,
  PROVIDER_LOCATIVE,
  describePrecondition,
  executionsNeedAttention,
} from "@/lib/access/describe";
import type { BatchExecutionResult } from "@/lib/access/executor";
import type { AccessProviderKey } from "@/lib/access/types";
import type {
  ImportAccessApprovals,
  ImportAccessPreviewRow,
} from "@/lib/member-import/access";

import { AccessOperationRow } from "./access-operation-row";
import { AccessResults } from "./access-results";

function providersOf(rows: readonly ImportAccessPreviewRow[]) {
  const keys = new Map<AccessProviderKey, boolean>();
  for (const row of rows) {
    for (const provider of row.preview.providers) {
      keys.set(
        provider.key,
        (keys.get(provider.key) ?? false) || provider.applyByDefault,
      );
    }
  }
  return keys;
}

function ProviderCheckbox({
  provider,
  checked,
  onChange,
}: {
  provider: AccessProviderKey;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  const id = useId();
  return (
    <div className="flex items-center gap-2">
      <Checkbox
        id={id}
        checked={checked}
        onCheckedChange={(value) => {
          onChange(value === true);
        }}
      />
      <Label htmlFor={id}>
        Zastosuj zmiany także {PROVIDER_LOCATIVE[provider]}
      </Label>
    </div>
  );
}

/**
 * Per-person platform changes of an import, confirmed once per platform
 * before anything is created (PLAN.md Faza 5: „Import … pokazują wynik dla
 * każdej osoby przed potwierdzeniem").
 */
export function useImportAccessReview() {
  const [rows, setRows] = useState<ImportAccessPreviewRow[] | null>(null);
  const [apply, setApply] = useState<Map<AccessProviderKey, boolean>>(
    new Map(),
  );
  const [labels, setLabels] = useState<DescribeLabels>({});
  const settle = useRef<((value: ImportAccessApprovals | null) => void) | null>(
    null,
  );

  function close(value: ImportAccessApprovals | null) {
    settle.current?.(value);
    settle.current = null;
    setRows(null);
  }

  /** Resolves with the approvals per row, `{}` when nothing changes, or `null` when cancelled. */
  async function review(
    loaded: ImportAccessPreviewRow[],
  ): Promise<ImportAccessApprovals | null> {
    if (loaded.length === 0) {
      return {};
    }
    setLabels({
      targets: Object.assign(
        {},
        ...loaded.map((row) => row.preview.labels.targets),
      ) as Record<string, string>,
    });
    return await new Promise((resolve) => {
      settle.current = resolve;
      setApply(providersOf(loaded));
      setRows(loaded);
    });
  }

  function approvals(): ImportAccessApprovals {
    return Object.fromEntries(
      (rows ?? []).map((row) => [
        String(row.rowNumber),
        Object.fromEntries(
          row.preview.providers.map((provider) => [
            provider.key,
            {
              apply: apply.get(provider.key) === true,
              fingerprint: provider.fingerprint,
            },
          ]),
        ),
      ]),
    );
  }

  const dialog =
    rows === null ? null : (
      <Dialog
        open
        onOpenChange={(open) => {
          if (!open) {
            close(null);
          }
        }}
      >
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>Zmiany dostępów dla importowanych osób</DialogTitle>
            <DialogDescription>
              Import zmieni też dostępy na platformach. Zanim zapiszesz, sprawdź
              je dla każdej osoby.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2 rounded-lg border p-3">
            {[...apply.entries()].map(([provider, checked]) => (
              <ProviderCheckbox
                key={provider}
                provider={provider}
                checked={checked}
                onChange={(value) => {
                  setApply(new Map(apply).set(provider, value));
                }}
              />
            ))}
          </div>
          <ul className="space-y-3">
            {rows.map((row) => (
              <li key={row.rowNumber} className="space-y-1">
                <p className="text-sm font-medium">
                  {row.fullName}{" "}
                  <span className="text-muted-foreground font-normal">
                    (wiersz {row.rowNumber})
                  </span>
                </p>
                <ul className="space-y-1">
                  {row.preview.providers.flatMap((provider) => [
                    ...provider.operations.map((operation, index) => (
                      <AccessOperationRow
                        // eslint-disable-next-line react/no-array-index-key
                        key={`${provider.key}-${index}`}
                        operation={operation}
                        labels={row.preview.labels}
                        avatars={row.preview.labels.avatars}
                        matchedAccounts={row.preview.labels.matchedAccounts}
                        reasons={[
                          ACCESS_PROVIDER_LABELS[provider.key],
                          ...operation.reasons,
                        ]}
                      />
                    )),
                    ...provider.blocked.map(({ operation, reason }, index) => (
                      <AccessOperationRow
                        // eslint-disable-next-line react/no-array-index-key
                        key={`${provider.key}-blocked-${index}`}
                        operation={operation}
                        labels={row.preview.labels}
                        blocked
                        note={
                          reason === "unauthorized" ||
                          operation.precondition === null
                            ? BLOCKED_UNAUTHORIZED_MESSAGE
                            : describePrecondition(
                                operation.precondition,
                                operation.target,
                              )
                        }
                      />
                    )),
                  ])}
                </ul>
              </li>
            ))}
          </ul>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                close(null);
              }}
            >
              <ArrowLeft aria-hidden="true" data-icon="inline-start" />
              Wróć
            </Button>
            <Button
              type="button"
              onClick={() => {
                close(approvals());
              }}
            >
              <Upload aria-hidden="true" data-icon="inline-start" />
              Importuj
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    );

  /** Target names from the last review, for the results in the summary. */
  return { review, dialog, labels };
}

/** Platform results per imported person, for the import summary. */
export function ImportAccessResults({
  rows,
  labels = {},
}: {
  labels?: DescribeLabels;
  rows: readonly {
    rowNumber: number;
    fullName: string;
    access?: BatchExecutionResult[];
  }[];
}) {
  const withResults = rows.filter(
    (row) => row.access !== undefined && executionsNeedAttention(row.access),
  );
  if (withResults.length === 0) {
    return null;
  }
  return (
    <section className="space-y-3 rounded-md border p-3">
      <h2 className="text-sm font-medium">Zmiany na platformach</h2>
      {withResults.map((row) => (
        <div key={row.rowNumber} className="space-y-1">
          <p className="text-sm font-medium">{row.fullName}</p>
          <AccessResults executions={row.access ?? []} labels={labels} />
        </div>
      ))}
    </section>
  );
}
