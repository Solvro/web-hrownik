"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";

import { applyAccessActions } from "@/actions/access";
import type { ApplyAccessActionsResult } from "@/actions/access";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { DescribeLabels } from "@/lib/access/describe";
import { executionsNeedAttention } from "@/lib/access/describe";
import type { PlannedOperation } from "@/lib/access/types";
import type { OperationIdentity } from "@/lib/schemas/access";
import { showActionError } from "@/lib/show-action-error";

import { AccessResults } from "./access-results";

export function toOperationIdentity(
  operation: PlannedOperation,
): OperationIdentity {
  return {
    provider: operation.provider,
    kind: operation.kind,
    targetKind: operation.target.kind,
    targetId: operation.target.id,
    accountId: operation.account?.accountId ?? null,
    memberId: operation.memberId,
    level: operation.level,
    grantee:
      operation.grantee === null
        ? null
        : { kind: operation.grantee.kind, id: operation.grantee.id },
  };
}

const rejectionMessages = {
  stale: "Stan zmienił się od wczytania strony — odśwież widok.",
  unauthorized: "Wymaga zarządu.",
  precondition: "Nie da się jej teraz wykonać (brak konta lub członkostwa).",
};

/**
 * Applies suggested operations (discrepancy corrections) and shows the
 * results that need a look: invite links, failures, rejected operations.
 */
export function useApplyOperations(labels: DescribeLabels) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<ApplyAccessActionsResult | null>(null);

  async function apply(operations: readonly PlannedOperation[]) {
    if (operations.length === 0) {
      return;
    }
    setPending(true);
    try {
      const outcome = await applyAccessActions(
        operations.map((operation) => toOperationIdentity(operation)),
      );
      if (
        outcome.rejected.length > 0 ||
        executionsNeedAttention(outcome.executions)
      ) {
        setResult(outcome);
      } else {
        toast.success("Zmiany zostały wykonane");
      }
      router.refresh();
    } catch (error) {
      showActionError(error);
    } finally {
      setPending(false);
    }
  }

  const dialog =
    result === null ? null : (
      <Dialog
        open
        onOpenChange={(open) => {
          if (!open) {
            setResult(null);
          }
        }}
      >
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>Wynik zmian na platformach</DialogTitle>
            <DialogDescription>
              Sprawdź, co udało się wykonać.
            </DialogDescription>
          </DialogHeader>
          <AccessResults executions={result.executions} labels={labels} />
          {result.rejected.length === 0 ? null : (
            <div className="space-y-1 text-sm">
              <p className="font-medium">Pominięte operacje</p>
              <ul className="text-muted-foreground list-disc pl-5">
                {result.rejected.map(({ operation, reason }) => (
                  <li
                    key={`${operation.kind}-${operation.targetId}-${operation.accountId ?? operation.memberId ?? ""}`}
                  >
                    {rejectionMessages[reason]}
                  </li>
                ))}
              </ul>
            </div>
          )}
          <DialogFooter>
            <Button
              type="button"
              onClick={() => {
                setResult(null);
              }}
            >
              Gotowe
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    );

  return { apply, pending, dialog };
}
