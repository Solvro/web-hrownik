import { and, eq, isNull } from "drizzle-orm";

import type { DatabaseExecutor } from "@/db";
import { db } from "@/db";
import { externalAccount, externalMembership } from "@/db/schema/access";
import { OperationError } from "@/lib/operation-error";
import { foldCaseAndDiacritics } from "@/lib/text-matching";

export interface DiscordLookupAccount {
  id: string;
  handle: string | null;
  displayName: string | null;
  avatarUrl: string | null;
}

export interface DiscordLookupResult {
  /** The account whose username equals the typed name. */
  exact: DiscordLookupAccount | null;
  /** Hints only: nothing is linked from them. */
  candidates: DiscordLookupAccount[];
}

const MAX_CANDIDATES = 5;
const MIN_PREFIX_LENGTH = 2;

function normalizeHandle(value: string): string {
  return value.trim().replace(/^@/u, "").toLowerCase();
}

function words(value: string): string[] {
  return foldCaseAndDiacritics(value).match(/\p{L}+/gu) ?? [];
}

/**
 * Looks the typed Discord name up in the scanned server inventory (accounts
 * nobody is linked to). A full username match is returned for confirmation;
 * prefixes of the username or nickname and the full name give hints only.
 */
export function matchDiscordAccounts(
  accounts: readonly DiscordLookupAccount[],
  typedName: string,
  fullName = "",
): DiscordLookupResult {
  const typed = normalizeHandle(typedName);
  const typedFolded = foldCaseAndDiacritics(typed);
  const nameWords = words(fullName);
  const exactMatches =
    typed === ""
      ? []
      : accounts.filter(
          ({ handle }) => normalizeHandle(handle ?? "") === typed,
        );
  const exact = exactMatches.length === 1 ? exactMatches[0] : null;
  const candidates = accounts
    .filter((account) => {
      if (account.id === exact?.id) {
        return false;
      }
      const handle = normalizeHandle(account.handle ?? "");
      const nickname = foldCaseAndDiacritics(account.displayName ?? "");
      if (
        typedFolded.length >= MIN_PREFIX_LENGTH &&
        (handle.startsWith(typed) ||
          words(nickname).some((word) => word.startsWith(typedFolded)) ||
          nickname.startsWith(typedFolded))
      ) {
        return true;
      }
      const nicknameWords = words(nickname);
      return (
        nameWords.length >= 2 &&
        nameWords.every((word) => nicknameWords.includes(word))
      );
    })
    .toSorted((left, right) =>
      (left.handle ?? "").localeCompare(right.handle ?? "", "pl"),
    )
    .slice(0, MAX_CANDIDATES);
  return { exact, candidates };
}

/** Accounts currently on the server that nobody is linked to. */
function onServerUnlinked() {
  return and(
    eq(externalAccount.provider, "discord"),
    isNull(externalAccount.memberId),
    eq(externalAccount.isBot, false),
    eq(externalAccount.disposition, "unmatched"),
    eq(externalMembership.targetKind, "discord_guild"),
    eq(externalMembership.state, "member"),
  );
}

const accountColumns = {
  id: externalAccount.id,
  handle: externalAccount.handle,
  displayName: externalAccount.displayName,
  avatarUrl: externalAccount.avatarUrl,
};

export async function lookupDiscordAccounts(
  typedName: string,
  fullName: string,
  executor: DatabaseExecutor = db,
): Promise<DiscordLookupResult> {
  if (typedName.trim() === "" && fullName.trim() === "") {
    return { exact: null, candidates: [] };
  }
  const accounts = await executor
    .selectDistinct(accountColumns)
    .from(externalAccount)
    .innerJoin(
      externalMembership,
      eq(externalMembership.externalAccountId, externalAccount.id),
    )
    .where(onServerUnlinked());
  return matchDiscordAccounts(accounts, typedName, fullName);
}

/**
 * The account to link to a new member, or an error when it isn't a plain,
 * unlinked account on the server any more or doesn't carry the typed name.
 */
export async function requireLinkableDiscordAccount(
  executor: DatabaseExecutor,
  accountId: string,
  typedName: string,
): Promise<DiscordLookupAccount> {
  const rows = await executor
    .selectDistinct(accountColumns)
    .from(externalAccount)
    .innerJoin(
      externalMembership,
      eq(externalMembership.externalAccountId, externalAccount.id),
    )
    .where(and(eq(externalAccount.id, accountId), onServerUnlinked()));
  const account = rows.at(0);
  if (account === undefined) {
    throw new OperationError(
      "conflict",
      "Tego konta Discord nie można już powiązać. Sprawdź nazwę jeszcze raz.",
      "discordHandleHint",
    );
  }
  if (
    normalizeHandle(account.handle ?? "") === "" ||
    normalizeHandle(account.handle ?? "") !== normalizeHandle(typedName)
  ) {
    throw new OperationError(
      "conflict",
      "Znalezione konto nie pasuje już do wpisanej nazwy. Sprawdź nazwę jeszcze raz.",
      "discordHandleHint",
    );
  }
  return account;
}
