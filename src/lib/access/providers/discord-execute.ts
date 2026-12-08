import {
  DiscordApiError,
  DiscordErrorCode,
  DiscordInvalidIdError,
  DiscordNetworkError,
  DiscordRateLimitError,
  addGuildMemberRole,
  createGuildInvite,
  getDiscordGuild,
  getDiscordGuildId,
  getDiscordInviteChannelId,
  getGuildMember,
  removeGuildMember,
  removeGuildMemberRole,
} from "@/lib/integrations/discord";

import type { PlannedOperation } from "../types";
import { guildTarget } from "./discord-scan";
import type { ExecutableOperation, OperationResult } from "./types";

/** Invite links stay valid for a week and work once. */
const INVITE_MAX_AGE_SECONDS = 7 * 24 * 60 * 60;
const MAX_REASON_PARTS = 3;

type Failure = Extract<OperationResult, { status: "failed" }>;

function fail(error: string, retryable = false): Failure {
  return { status: "failed", error, retryable };
}

function auditReason(operation: PlannedOperation, action: string): string {
  const reasons = operation.reasons.slice(0, MAX_REASON_PARTS).join("; ");
  return reasons === ""
    ? `HRownik: ${action}`
    : `HRownik: ${action} (${reasons})`;
}

function isUnknown(error: unknown, code: number): error is DiscordApiError {
  return (
    error instanceof DiscordApiError &&
    error.status === 404 &&
    error.code === code
  );
}

function leftGuild(): NonNullable<Failure["memberships"]> {
  const guildId = getDiscordGuildId();
  return guildId === null
    ? []
    : [{ target: guildTarget(guildId), update: null }];
}

function permissionMessage(operation: PlannedOperation): string {
  if (operation.kind === "invite") {
    return "Bot nie może tworzyć zaproszeń. Sprawdź uprawnienie „Tworzenie zaproszeń” na kanale zaproszeń.";
  }
  if (operation.kind === "remove_from_platform") {
    return "Bot nie może usunąć tej osoby z serwera. Brakuje uprawnienia „Wyrzucanie członków” albo osoba ma rolę nad rolą bota.";
  }
  return "Bot nie może zmienić tej roli. Sprawdź uprawnienie „Zarządzanie rolami” i czy rola bota jest nad zmienianą rolą.";
}

/**
 * Maps a Discord failure to a result the executor can retry or report.
 * Unknown errors are rethrown rather than guessed at.
 */
export function failureOf(
  error: unknown,
  operation: PlannedOperation,
): Failure {
  if (error instanceof DiscordRateLimitError) {
    return {
      ...fail(
        "Discord ograniczył liczbę zapytań. Operacja zostanie ponowiona automatycznie.",
        true,
      ),
      retryAfterMs: error.retryAfterMs,
    };
  }
  if (error instanceof DiscordApiError) {
    if (error.status >= 500) {
      return fail(
        "Discord jest chwilowo niedostępny. Spróbujemy ponownie.",
        true,
      );
    }
    if (error.status === 401) {
      return fail("Token bota Discorda jest nieprawidłowy.");
    }
    if (
      error.status === 403 ||
      error.code === DiscordErrorCode.MISSING_PERMISSIONS ||
      error.code === DiscordErrorCode.MISSING_ACCESS
    ) {
      return fail(permissionMessage(operation));
    }
    if (isUnknown(error, DiscordErrorCode.UNKNOWN_ROLE)) {
      return fail("Tej roli nie ma już na serwerze Discord.");
    }
    return fail("Discord odrzucił operację.");
  }
  if (error instanceof DiscordInvalidIdError) {
    return fail("Nieprawidłowe ID konta lub roli Discorda.");
  }
  if (error instanceof DiscordNetworkError) {
    return fail(
      "Nie udało się połączyć z Discordem. Spróbujemy ponownie.",
      true,
    );
  }
  throw error;
}

function requireAccount(operation: ExecutableOperation): string | Failure {
  return operation.account === null
    ? fail("Członek nie ma powiązanego konta na Discordzie.")
    : operation.account.externalId;
}

async function invite(
  operation: ExecutableOperation,
): Promise<OperationResult> {
  if (getDiscordInviteChannelId() === null) {
    return fail("Nie ustawiono kanału zaproszeń Discorda.");
  }
  if (operation.account !== null) {
    const existing = await getGuildMember(operation.account.externalId);
    if (existing !== null) {
      return {
        status: "succeeded",
        detail: "Konto jest już na serwerze.",
        membership: { state: "member" },
      };
    }
  }
  const created = await createGuildInvite({
    maxAge: INVITE_MAX_AGE_SECONDS,
    maxUses: 1,
    unique: true,
  });
  return {
    status: "succeeded",
    inviteUrl: created.url,
    membership: { state: "invited", expiresAt: created.expiresAt },
  };
}

async function changeRole(
  operation: ExecutableOperation,
  grant: boolean,
): Promise<OperationResult> {
  const accountId = requireAccount(operation);
  if (typeof accountId !== "string") {
    return accountId;
  }
  try {
    if (grant) {
      await addGuildMemberRole(
        accountId,
        operation.target.id,
        auditReason(operation, "dodanie roli"),
      );
      return { status: "succeeded" };
    }
    await removeGuildMemberRole(
      accountId,
      operation.target.id,
      auditReason(operation, "odebranie roli"),
    );
    return { status: "succeeded" };
  } catch (error) {
    if (!grant && isUnknown(error, DiscordErrorCode.UNKNOWN_ROLE)) {
      return {
        status: "succeeded",
        detail: "Roli nie ma już na serwerze.",
        memberships: [{ target: operation.target, update: null }],
      };
    }
    if (!isUnknown(error, DiscordErrorCode.UNKNOWN_MEMBER)) {
      throw error;
    }
    const memberships = [
      ...leftGuild(),
      { target: operation.target, update: null },
    ];
    // Nothing left to take away; a missing account can't receive a role.
    return grant
      ? {
          ...fail("Konto nie jest już na serwerze Discord."),
          memberships,
        }
      : {
          status: "succeeded",
          detail: "Konto nie jest już na serwerze.",
          memberships,
        };
  }
}

async function kick(operation: ExecutableOperation): Promise<OperationResult> {
  const accountId = requireAccount(operation);
  if (typeof accountId !== "string") {
    return accountId;
  }
  const guild = await getDiscordGuild();
  if (accountId === guild.owner_id) {
    return fail("Nie można usunąć właściciela serwera.");
  }
  try {
    await removeGuildMember(
      accountId,
      auditReason(operation, "usunięcie z serwera"),
    );
    return { status: "succeeded" };
  } catch (error) {
    if (isUnknown(error, DiscordErrorCode.UNKNOWN_MEMBER)) {
      return { status: "succeeded", detail: "Konta nie było już na serwerze." };
    }
    throw error;
  }
}

async function run(operation: ExecutableOperation): Promise<OperationResult> {
  switch (operation.kind) {
    case "invite": {
      return invite(operation);
    }
    case "add": {
      return changeRole(operation, true);
    }
    case "remove": {
      return changeRole(operation, false);
    }
    case "remove_from_platform": {
      return kick(operation);
    }
    case "cancel_invite": {
      // Invite codes are never stored, so there is nothing to revoke on
      // Discord. The link is single-use and expires on its own; dropping the
      // record only stops HRownik from waiting for the account.
      return {
        status: "succeeded",
        detail:
          "Zaproszenie usunięte z HRownika. Wysłany link wygaśnie samoczynnie.",
      };
    }
    case "set_level":
    case "set_target_permission": {
      return fail("Ta operacja nie jest obsługiwana na Discordzie.");
    }
  }
}

export async function executeDiscordOperation(
  operation: ExecutableOperation,
): Promise<OperationResult> {
  try {
    return await run(operation);
  } catch (error) {
    return failureOf(error, operation);
  }
}

/** Whether the platform already matches what the operation asks for. */
export async function readDiscordLiveState(
  operation: ExecutableOperation,
): Promise<"applied" | "not_applied" | "unknown"> {
  if (operation.account === null) {
    return "unknown";
  }
  try {
    if (operation.kind === "add" || operation.kind === "remove") {
      const member = await getGuildMember(operation.account.externalId);
      if (member === null) {
        // Execution reports the missing account and updates the snapshot.
        return "not_applied";
      }
      const holds = member.roles.includes(operation.target.id);
      return holds === (operation.kind === "add") ? "applied" : "not_applied";
    }
    if (operation.kind === "remove_from_platform") {
      const member = await getGuildMember(operation.account.externalId);
      return member === null ? "applied" : "not_applied";
    }
    // Invites must report the account's real state themselves.
    return "unknown";
  } catch {
    // The operation itself will hit the same error and report it properly.
    return "unknown";
  }
}
