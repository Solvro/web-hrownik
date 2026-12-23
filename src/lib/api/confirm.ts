import {
  BLOCKED_UNAUTHORIZED_MESSAGE,
  OPERATION_KIND_LABELS,
  accountName,
  describeOperation,
  describePrecondition,
  isDestructiveOperation,
  targetLabel,
} from "@/lib/access/describe";
import type { BatchExecutionResult } from "@/lib/access/executor";
import { STALE_PREVIEW_MESSAGE } from "@/lib/access/messages";
import type {
  AccessApprovals,
  AccessPreview,
  AccessPreviewLabels,
} from "@/lib/access/operations";
import type { PreparedChange } from "@/lib/access/prepared-change";
import { commitChange, previewChange } from "@/lib/access/prepared-change";
import type { AccessProviderKey, PlannedOperation } from "@/lib/access/types";
import { describeActionError } from "@/lib/action-error";
import type { Confirmation } from "@/lib/schemas/api-confirmation";

export interface DescribedOperation {
  description: string;
  member: string | null;
  account: string | null;
  /** Takes access away. */
  destructive: boolean;
  /** A further effect or condition, e.g. an invitation sent along the way. */
  note: string | null;
}

export interface PlatformPreview {
  platform: AccessProviderKey;
  label: string;
  fingerprint: string;
  operations: DescribedOperation[];
  /** Never executed; they stay visible in HRownik as discrepancies. */
  blocked: (DescribedOperation & { reason: string })[];
}

export interface PlatformResult {
  platform: AccessProviderKey | null;
  /** The platform was busy; a background job finishes the operations. */
  queued: boolean;
  operations: {
    description: string;
    member: string | null;
    status: string;
    error: string | null;
    /** Single-use invite link. It isn't stored, so this is the only copy. */
    inviteUrl: string | null;
  }[];
}

export interface ConfirmationRequired {
  status: "confirmation_required";
  message: string;
  platforms: PlatformPreview[];
  notes: string[];
}

export type ConfirmedChange<T> =
  | ConfirmationRequired
  | {
      status: "saved";
      result: T;
      platforms: PlatformResult[];
      /** What the change implied but this call didn't do. */
      notApplied: PlatformPreview[];
      notes: string[];
    };

const CONFIRMATION_REQUIRED_MESSAGE =
  "Nic jeszcze nie zapisano. Ta zmiana wpływa na zewnętrzne platformy. Pokaż listę zmian użytkownikowi, a po jego decyzji powtórz wywołanie z tymi samymi danymi i polem `confirmation`.";

function describePlanned(
  operation: PlannedOperation,
  labels: AccessPreviewLabels,
): DescribedOperation {
  return {
    description: describeOperation(operation, labels),
    member:
      operation.memberId === null
        ? null
        : (labels.members[operation.memberId] ?? null),
    account: operation.account === null ? null : accountName(operation.account),
    destructive: isDestructiveOperation(operation),
    note:
      operation.precondition === null
        ? null
        : describePrecondition(operation.precondition, operation.target),
  };
}

function describePreview(preview: AccessPreview): PlatformPreview[] {
  return preview.providers
    .filter(
      ({ operations, blocked }) => operations.length > 0 || blocked.length > 0,
    )
    .map((provider) => ({
      platform: provider.key,
      label: provider.label,
      fingerprint: provider.fingerprint,
      operations: provider.operations.map((operation) =>
        describePlanned(operation, preview.labels),
      ),
      blocked: provider.blocked.map(({ operation, reason }) => ({
        ...describePlanned(operation, preview.labels),
        reason:
          reason === "precondition" && operation.precondition !== null
            ? describePrecondition(operation.precondition, operation.target)
            : BLOCKED_UNAUTHORIZED_MESSAGE,
      })),
    }));
}

function describeExecutions(
  executions: readonly BatchExecutionResult[],
  labels: AccessPreviewLabels,
): PlatformResult[] {
  // A member created by the change got another ID in the preview, which was
  // rolled back. With only one person involved, the name is still theirs.
  const names = Object.values(labels.members);
  const onlyName = names.length === 1 ? names[0] : null;
  return executions.map((execution) => ({
    platform: execution.provider,
    queued: execution.queued,
    operations: execution.operations.map((operation) => ({
      description: `${OPERATION_KIND_LABELS[operation.kind]}: ${targetLabel(operation.target, labels)}`,
      member:
        operation.memberId === null
          ? null
          : (labels.members[operation.memberId] ?? onlyName),
      status: operation.status,
      // May hold a raw exception message, kept for the operation history.
      error:
        operation.error === null
          ? null
          : describeActionError(operation.error).description,
      inviteUrl: operation.inviteUrl,
    })),
  }));
}

/**
 * The API counterpart of the UI's diff panel. Platform changes are only made
 * after the caller sends back the fingerprint of the exact plan it was shown;
 * changes without platform effects are saved at once.
 */
export async function runConfirmedChange<T>(
  change: PreparedChange<T>,
  confirmation?: Confirmation,
): Promise<ConfirmedChange<T>> {
  try {
    return await previewAndCommit(change, confirmation);
  } catch (error) {
    // The plan changed between our own preview and the commit, so nothing was
    // saved. The second run shows the new plan or saves without one.
    if (error instanceof Error && error.message === STALE_PREVIEW_MESSAGE) {
      return previewAndCommit(change, confirmation);
    }
    throw error;
  }
}

async function previewAndCommit<T>(
  change: PreparedChange<T>,
  confirmation?: Confirmation,
): Promise<ConfirmedChange<T>> {
  const preview = await previewChange(change);
  const decisions = confirmation?.platforms ?? {};
  const notes = preview.notes ?? [];

  const undecided = preview.providers.some(
    ({ key, operations }) =>
      operations.length > 0 && decisions[key] === undefined,
  );
  // With nothing left to do on the platform (e.g. the same call repeated after
  // a lost response) there is nothing to confirm again.
  const stale = preview.providers.some(({ key, operations, fingerprint }) => {
    const decision = decisions[key];
    return (
      operations.length > 0 &&
      decision?.apply === true &&
      decision.fingerprint !== fingerprint
    );
  });
  if (undecided || stale) {
    return {
      status: "confirmation_required",
      message: stale ? STALE_PREVIEW_MESSAGE : CONFIRMATION_REQUIRED_MESSAGE,
      platforms: describePreview(preview),
      notes,
    };
  }

  // A platform without executable changes needs no decision, but its
  // fingerprint still goes along: if changes appear before the commit, the
  // save is refused instead of leaving them out silently.
  const approved: AccessApprovals = Object.fromEntries(
    preview.providers.map(({ key, fingerprint }) => [
      key,
      { apply: decisions[key]?.apply ?? true, fingerprint },
    ]),
  );
  const { result, executions } = await commitChange(change, approved);
  return {
    status: "saved",
    result,
    platforms: describeExecutions(executions, preview.labels),
    notApplied: describePreview(preview).flatMap((platform) => {
      const operations =
        decisions[platform.platform]?.apply === false
          ? platform.operations
          : [];
      return operations.length === 0 && platform.blocked.length === 0
        ? []
        : [{ ...platform, operations }];
    }),
    notes,
  };
}
