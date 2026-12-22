import * as z from "zod";

import { db } from "@/db";
import { loadActor } from "@/lib/actor";
import { OperationError } from "@/lib/operation-error";
import { confirmationSchema } from "@/lib/schemas/api-confirmation";

import { recordApiAudit } from "./audit";
import type { AuthenticatedApiKey } from "./authenticate";
import type { CommandResult, WriteCommand } from "./commands/define";
import type { ApiErrorBody } from "./errors";
import { describeApiError } from "./errors";

export const READ_ONLY_KEY_MESSAGE =
  "Ten klucz API pozwala tylko na odczyt. Do zmian potrzebny jest klucz z dostępem do zapisu.";
export const OWNERLESS_KEY_MESSAGE =
  "Osoba, która utworzyła ten klucz, nie jest już w HRowniku. Wygeneruj nowy klucz.";

// Wrapped, so issue paths start at the request's root.
const confirmationFieldSchema = z.object({
  confirmation: confirmationSchema.nullish(),
});

export type CommandExecution =
  { ok: true; result: CommandResult } | { ok: false; error: ApiErrorBody };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Runs a command for an authenticated key: checks the key's access, loads the
 * owner's current permissions and records the attempt. Never throws.
 */
export async function executeCommand(
  command: WriteCommand,
  {
    key,
    source,
    input,
  }: { key: AuthenticatedApiKey; source: "api" | "mcp"; input: unknown },
): Promise<CommandExecution> {
  const fields = isRecord(input) ? input : {};
  const { confirmation: rawConfirmation, ...values } = fields;
  const rawId = command.idField === null ? null : values[command.idField];
  const audit = {
    source,
    key,
    command: command.name,
    entityType: command.entityType,
    // Only names the command knows: anything else is the caller's free text.
    changedFields: Object.keys(values).filter(
      (name) =>
        name !== command.idField && Object.hasOwn(command.input.shape, name),
    ),
  };

  try {
    if (key.access !== "write") {
      throw new OperationError("forbidden", READ_ONLY_KEY_MESSAGE);
    }
    if (key.createdByMemberId === null) {
      throw new OperationError("forbidden", OWNERLESS_KEY_MESSAGE);
    }
    if (!isRecord(input)) {
      throw new OperationError("invalid", "Dane muszą być obiektem JSON.");
    }
    const { confirmation } = confirmationFieldSchema.parse({
      confirmation: rawConfirmation,
    });
    const actor = await loadActor(key.createdByMemberId, source);
    return {
      ok: true,
      result: await command.run(values, {
        actor,
        confirmation: confirmation ?? undefined,
        audit,
      }),
    };
  } catch (error) {
    const described = describeApiError(error);
    // A read key can't change anything; logging each attempt would only let a
    // leaked key fill the audit table.
    if (key.access !== "write") {
      return { ok: false, error: described };
    }
    try {
      await recordApiAudit(
        db,
        {
          ...audit,
          entityId:
            typeof rawId === "string" && rawId.length <= 200 ? rawId : null,
        },
        { outcome: "rejected", errorCode: described.code },
      );
    } catch (auditError) {
      console.error("[api] could not record a rejected change", auditError);
    }
    return { ok: false, error: described };
  }
}
