import { Badge } from "@/components/ui/badge";
import { ACCESS_PROVIDER_LABELS } from "@/lib/access/catalog";
import type { DescribeLabels } from "@/lib/access/describe";
import { OPERATION_STATUS_LABELS } from "@/lib/access/describe";
import type { BatchExecutionResult } from "@/lib/access/executor";
import type { OperationStatus, PlannedOperation } from "@/lib/access/types";

import { AccessOperationRow } from "./access-operation-row";
import { InviteLink } from "./invite-link";

const statusVariant: Record<
  OperationStatus,
  "secondary" | "destructive" | "outline"
> = {
  pending: "outline",
  running: "outline",
  succeeded: "secondary",
  failed: "destructive",
  skipped: "outline",
  cancelled: "outline",
};

export function OperationStatusBadge({ status }: { status: OperationStatus }) {
  return (
    <Badge variant={statusVariant[status]}>
      {OPERATION_STATUS_LABELS[status]}
    </Badge>
  );
}

function resultKey(operation: {
  kind: string;
  target: { kind: string; id: string };
  account: { externalId: string } | null;
}) {
  return [
    operation.kind,
    operation.target.kind,
    operation.target.id,
    operation.account?.externalId ?? "-",
  ].join("|");
}

/**
 * What happened on each platform after a confirmed change: per-operation
 * status, invite links to hand over (shown once) and queued work.
 */
export function AccessResults({
  executions,
  labels,
  planned = [],
}: {
  executions: readonly BatchExecutionResult[];
  labels: DescribeLabels;
  /** The previewed operations, for levels the results don't repeat. */
  planned?: readonly PlannedOperation[];
}) {
  const plannedByKey = new Map(
    planned.map((operation) => [resultKey(operation), operation]),
  );
  return (
    <div className="space-y-4">
      {executions.map((execution) => (
        <section key={execution.batchId} className="space-y-2">
          <h3 className="text-sm font-medium">
            {execution.provider === null
              ? "Platforma"
              : ACCESS_PROVIDER_LABELS[execution.provider]}
          </h3>
          {execution.queued ? (
            <p className="text-muted-foreground text-sm">
              Platforma była zajęta, więc część zmian dokończy się w tle w ciągu
              kilku minut.
            </p>
          ) : null}
          <ul className="space-y-1">
            {execution.operations.map((operation) => {
              const plannedOperation = plannedByKey.get(resultKey(operation));
              return (
                <AccessOperationRow
                  key={operation.id}
                  operation={{
                    previousLevel: null,
                    level: null,
                    grantee: null,
                    ...plannedOperation,
                    ...operation,
                  }}
                  labels={labels}
                  note={
                    operation.status === "failed"
                      ? "Nie udało się. Operację można ponowić w historii integracji."
                      : operation.status === "pending"
                        ? "Czeka w kolejce na ponowienie."
                        : undefined
                  }
                >
                  <OperationStatusBadge status={operation.status} />
                </AccessOperationRow>
              );
            })}
          </ul>
          {execution.operations.map((operation) =>
            operation.inviteUrl === null ? null : (
              <InviteLink key={operation.id} url={operation.inviteUrl} />
            ),
          )}
        </section>
      ))}
    </div>
  );
}
