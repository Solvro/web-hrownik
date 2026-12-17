import { revalidatePath } from "next/cache";
import type * as z from "zod";

import type { PreparedChange } from "@/lib/access/prepared-change";
import type { Actor } from "@/lib/actor";
import type { Confirmation } from "@/lib/schemas/api-confirmation";

import type { AuditEntry } from "../audit";
import { recordApiAudit } from "../audit";
import type {
  ConfirmationRequired,
  PlatformPreview,
  PlatformResult,
} from "../confirm";
import { runConfirmedChange } from "../confirm";

export type CommandEntity =
  | "member"
  | "role_assignment"
  | "project"
  | "team"
  | "team_membership"
  | "section";

export interface CommandOutcome {
  /** Returned to the caller; always has the affected record's `id`. */
  data: { id: string } & Record<string, unknown>;
  /** Paths to refresh in the UI. */
  revalidate: string[];
}

export interface PreparedCommand<T> {
  change: PreparedChange<T>;
  outcome: (result: T) => CommandOutcome;
  /** Best-effort side effects after the commit; a failure is only logged. */
  afterCommit?: (result: T) => Promise<void>;
}

export type CommandResult =
  | ConfirmationRequired
  | {
      status: "saved";
      data: CommandOutcome["data"];
      platforms: PlatformResult[];
      notApplied: PlatformPreview[];
      notes: string[];
    };

export interface CommandContext {
  actor: Actor;
  confirmation: Confirmation | undefined;
  audit: Omit<AuditEntry, "entityId">;
}

/**
 * One write operation of the public API. The REST route and the MCP tool are
 * both generated from it, so they can't drift apart.
 */
export interface WriteCommand {
  /** snake_case; also the MCP tool name. */
  name: string;
  title: string;
  /** Polish, for a person or a model choosing the operation. */
  description: string;
  entityType: CommandEntity;
  /** Input field holding the changed record's ID; null when creating. */
  idField: string | null;
  input: z.ZodObject;
  run: (input: unknown, context: CommandContext) => Promise<CommandResult>;
}

export function defineCommand<Schema extends z.ZodObject, T>(
  definition: Omit<WriteCommand, "input" | "run"> & {
    input: Schema;
    prepare: (
      actor: Actor,
      input: z.infer<Schema>,
    ) => PreparedCommand<T> | Promise<PreparedCommand<T>>;
  },
): WriteCommand {
  const { prepare, ...command } = definition;
  return {
    ...command,
    run: async (rawInput, { actor, confirmation, audit }) => {
      const input = definition.input.parse(rawInput);
      const { change, outcome, afterCommit } = await prepare(actor, input);
      const confirmed = await runConfirmedChange(
        {
          ...change,
          // Same transaction, so no change is ever saved without its entry.
          mutate: async (tx) => {
            const result = await change.mutate(tx);
            await recordApiAudit(
              tx,
              { ...audit, entityId: outcome(result).data.id },
              { outcome: "saved" },
            );
            return result;
          },
        },
        confirmation,
      );
      if (confirmed.status === "confirmation_required") {
        return confirmed;
      }
      const { result, ...rest } = confirmed;
      const { data, revalidate } = outcome(result);
      // Already saved: an error here must not look like a refused change or
      // lose a single-use invite link.
      try {
        await afterCommit?.(result);
        for (const path of revalidate) {
          revalidatePath(path);
        }
      } catch (error) {
        console.error(`[api] ${command.name}: follow-up failed`, error);
      }
      return { ...rest, data };
    },
  };
}
