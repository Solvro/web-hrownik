import { Badge } from "@/components/ui/badge";
import { ACCESS_PROVIDER_LABELS } from "@/lib/access/catalog";
import type { DescribeLabels } from "@/lib/access/describe";
import { OPERATION_STATUS_LABELS, groupByMember } from "@/lib/access/describe";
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
  byMember = false,
}: {
  executions: readonly BatchExecutionResult[];
  labels: DescribeLabels;
  /** The previewed operations, for levels the results don't repeat. */
  planned?: readonly PlannedOperation[];
  /** For changes of several people: results and invite links per person. */
  byMember?: boolean;
}) {
  const plannedByKey = new Map(
    planned.map((operation) => [resultKey(operation), operation]),
  );
  const resultsOf = (operations: BatchExecutionResult["operations"]) => (
    <>
      <ul className="space-y-1">
        {operations.map((operation) => {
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
                  ? "Nie udało się. Spróbuj ponownie w zakładce Historia."
                  : operation.status === "pending"
                    ? "Czeka na ponowienie."
                    : undefined
              }
            >
              <OperationStatusBadge status={operation.status} />
            </AccessOperationRow>
          );
        })}
      </ul>
      {operations.map((operation) =>
        operation.inviteUrl === null ? null : (
          <InviteLink key={operation.id} url={operation.inviteUrl} />
        ),
      )}
    </>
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
              Platforma była zajęta, więc część zmian dokończymy w tle w ciągu
              kilku minut.
            </p>
          ) : null}
          {byMember
            ? groupByMember(
                execution.operations,
                ({ memberId }) => memberId,
                labels,
              ).map((group) => (
                <div key={group.memberId ?? ""} className="space-y-1">
                  {group.name === null ? null : (
                    <p className="text-sm font-medium">{group.name}</p>
                  )}
                  {resultsOf(group.items)}
                </div>
              ))
            : resultsOf(execution.operations)}
        </section>
      ))}
    </div>
  );
}
