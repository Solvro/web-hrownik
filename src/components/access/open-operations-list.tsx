"use client";
import { RotateCw, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";

import { cancelOperation, retryOperation } from "@/actions/access";
import { RelativeTime } from "@/components/relative-time";
import { Button } from "@/components/ui/button";
import type { OpenOperationRow } from "@/lib/access/views";
import { showActionError } from "@/lib/show-action-error";

import { AccessOperationRow } from "./access-operation-row";
import { OperationStatusBadge } from "./access-results";
import { InviteLink } from "./invite-link";

/** Failed or queued platform operations, with „Ponów" and „Anuluj". */
export function OpenOperationsList({
  operations,
  canAct,
}: {
  operations: OpenOperationRow[];
  canAct: boolean;
}) {
  const router = useRouter();
  const [pending, setPending] = useState<string | null>(null);
  const [inviteUrl, setInviteUrl] = useState<string | null>(null);

  async function run(id: string, action: "retry" | "cancel") {
    setPending(id);
    try {
      if (action === "retry") {
        const result = await retryOperation(id);
        setInviteUrl(result?.inviteUrl ?? null);
        toast[result?.status === "succeeded" ? "success" : "error"](
          result?.status === "succeeded"
            ? "Operacja wykonana"
            : "Znowu się nie udało",
        );
      } else {
        await cancelOperation(id);
        toast.success("Operacja anulowana");
      }
      router.refresh();
    } catch (error) {
      showActionError(error);
    } finally {
      setPending(null);
    }
  }

  if (operations.length === 0) {
    return (
      <p className="text-muted-foreground text-sm">
        Nic nie czeka na ponowienie.
      </p>
    );
  }
  return (
    <div className="space-y-2">
      {inviteUrl === null ? null : <InviteLink url={inviteUrl} />}
      <ul className="space-y-1">
        {operations.map((operation) => (
          <AccessOperationRow
            key={operation.id}
            operation={{
              kind: operation.kind,
              target: operation.target,
              level: operation.level,
              previousLevel: operation.previousLevel,
              grantee: null,
              account: null,
              memberId: null,
            }}
            labels={{
              targets: {
                [`${operation.target.provider}:${operation.target.kind}:${operation.target.id}`]:
                  operation.targetLabel,
              },
            }}
            reasons={[
              operation.subject,
              `Liczba prób: ${String(operation.attempts)}`,
            ]}
            note={
              operation.status === "failed"
                ? "Nie udało się wykonać."
                : undefined
            }
          >
            <div className="flex flex-col items-end gap-1">
              <OperationStatusBadge status={operation.status} />
              {operation.nextAttemptAt === null ? null : (
                <span className="text-muted-foreground text-xs">
                  ponowienie <RelativeTime date={operation.nextAttemptAt} />
                </span>
              )}
              {canAct ? (
                <div className="flex gap-1">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={pending !== null}
                    onClick={() => void run(operation.id, "retry")}
                  >
                    <RotateCw aria-hidden="true" data-icon="inline-start" />
                    Ponów
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={pending !== null}
                    onClick={() => void run(operation.id, "cancel")}
                  >
                    <X aria-hidden="true" data-icon="inline-start" />
                    Anuluj
                  </Button>
                </div>
              ) : null}
            </div>
          </AccessOperationRow>
        ))}
      </ul>
    </div>
  );
}
