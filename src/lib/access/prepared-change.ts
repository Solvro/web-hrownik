import type { Actor } from "@/lib/actor";

import type {
  AccessApprovals,
  AccessChangeScope,
  AccessMutation,
  AccessPreview,
  CommitResult,
} from "./operations";
import { commitWithAccessChanges, previewAccessChanges } from "./operations";

/**
 * An authorized and validated change that hasn't touched the database yet.
 * Server actions, the REST API and MCP build it with the same functions, then
 * preview or commit it.
 */
export interface PreparedChange<T> extends AccessChangeScope<T> {
  actor: Actor;
  /** E.g. "member.update"; the API and MCP add their prefix. */
  origin: string;
  /** Database only; runs twice (preview, commit). */
  mutate: AccessMutation<T>;
  /** Non-blocking remarks for whoever confirms the change. */
  notes?: string[];
}

export async function previewChange<T>(
  change: PreparedChange<T>,
): Promise<AccessPreview> {
  const { actor, mutate, memberIds, createdMemberIds, notes } = change;
  const preview = await previewAccessChanges(mutate, {
    memberIds,
    createdMemberIds,
    permissions: actor.permissions,
  });
  return notes === undefined || notes.length === 0
    ? preview
    : { ...preview, notes: [...(preview.notes ?? []), ...notes] };
}

export async function commitChange<T>(
  change: PreparedChange<T>,
  approved: AccessApprovals,
): Promise<CommitResult<T>> {
  const { actor, origin, mutate, memberIds, createdMemberIds } = change;
  return commitWithAccessChanges(mutate, {
    memberIds,
    createdMemberIds,
    permissions: actor.permissions,
    approved,
    origin: actor.source === "ui" ? origin : `${actor.source}.${origin}`,
  });
}
