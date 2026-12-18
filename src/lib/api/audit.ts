import type { DatabaseExecutor } from "@/db";
import { apiAuditEvent } from "@/db/schema/api-keys";

import type { AuthenticatedApiKey } from "./authenticate";
import type { ApiErrorCode } from "./errors";

export interface AuditEntry {
  source: "api" | "mcp";
  key: AuthenticatedApiKey;
  command: string;
  entityType: string;
  entityId: string | null;
  /** Field names only, never values. */
  changedFields: string[];
}

export async function recordApiAudit(
  executor: DatabaseExecutor,
  entry: AuditEntry,
  outcome:
    { outcome: "saved" } | { outcome: "rejected"; errorCode: ApiErrorCode },
): Promise<void> {
  await executor.insert(apiAuditEvent).values({
    source: entry.source,
    apiKeyId: entry.key.id,
    apiKeyName: entry.key.name,
    apiKeyPrefix: entry.key.keyPrefix,
    actorMemberId: entry.key.createdByMemberId,
    command: entry.command,
    entityType: entry.entityType,
    entityId: entry.entityId,
    changedFields: entry.changedFields,
    outcome: outcome.outcome,
    errorCode: outcome.outcome === "rejected" ? outcome.errorCode : null,
  });
}
