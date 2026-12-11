"use client";
import { Check, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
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
import {
  executionsNeedAttention,
  isDestructiveOperation,
} from "@/lib/access/describe";
import type { PlannedOperation } from "@/lib/access/types";
import type { OperationIdentity } from "@/lib/schemas/access";
import { showActionError } from "@/lib/show-action-error";

import { AccessOperationRow } from "./access-operation-row";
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
  stale: "Coś się zmieniło w międzyczasie. Odśwież stronę.",
  unauthorized: "Może to zrobić tylko zarząd.",
  precondition:
    "Nie da się tego teraz zrobić: brakuje powiązanego konta albo osoba nie dołączyła jeszcze do platformy.",
};

/** Single non-destructive operations run at once; everything else asks first. */
function needsConfirmation(operations: readonly PlannedOperation[]) {
  return (
    operations.length > 1 ||
    operations.some((operation) => isDestructiveOperation(operation))
  );
}

/**
 * Applies suggested operations (discrepancy corrections) and shows the
 * results that need a look: invite links, failures, rejected operations.
 * Destructive or multiple operations are confirmed in a dialog first.
 * `apply` resolves to whether the operations were actually run.
 */
export function useApplyOperations(labels: DescribeLabels) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<ApplyAccessActionsResult | null>(null);
  const [toConfirm, setToConfirm] = useState<
    readonly PlannedOperation[] | null
  >(null);
  const settleConfirmation = useRef<((confirmed: boolean) => void) | null>(
    null,
  );

  function closeConfirmation(confirmed: boolean) {
    setToConfirm(null);
    settleConfirmation.current?.(confirmed);
    settleConfirmation.current = null;
  }

  async function apply(operations: readonly PlannedOperation[]) {
    if (operations.length === 0) {
      return false;
    }
    if (needsConfirmation(operations)) {
      const confirmed = await new Promise<boolean>((resolve) => {
        settleConfirmation.current = resolve;
        setToConfirm(operations);
      });
      if (!confirmed) {
        return false;
      }
    }
    return run(operations);
  }

  async function run(operations: readonly PlannedOperation[]) {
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
        toast.success("Zmiany wprowadzone");
      }
      router.refresh();
      return true;
    } catch (error) {
      showActionError(error);
      return false;
    } finally {
      setPending(false);
    }
  }

  const confirmDialog =
    toConfirm === null ? null : (
      <Dialog
        open
        onOpenChange={(open) => {
          if (!open) {
            closeConfirmation(false);
          }
        }}
      >
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>Potwierdź zmiany na platformach</DialogTitle>
            <DialogDescription>
              {toConfirm.some((operation) => isDestructiveOperation(operation))
                ? "Część zmian odbiera dostęp. Sprawdź, co się zmieni."
                : "Sprawdź, co się zmieni."}
            </DialogDescription>
          </DialogHeader>
          <ul className="space-y-1">
            {toConfirm.map((operation, index) => (
              <AccessOperationRow
                // eslint-disable-next-line react/no-array-index-key
                key={index}
                operation={operation}
                labels={labels}
                showMember
              />
            ))}
          </ul>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                closeConfirmation(false);
              }}
            >
              <X aria-hidden="true" data-icon="inline-start" />
              Anuluj
            </Button>
            <Button
              type="button"
              variant={
                toConfirm.some((operation) => isDestructiveOperation(operation))
                  ? "destructive"
                  : "default"
              }
              onClick={() => {
                closeConfirmation(true);
              }}
            >
              <Check aria-hidden="true" data-icon="inline-start" />
              Wykonaj
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    );

  const resultDialog =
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
              <Check aria-hidden="true" data-icon="inline-start" />
              Gotowe
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    );

  const dialog = (
    <>
      {confirmDialog}
      {resultDialog}
    </>
  );

  return { apply, pending, dialog };
}
