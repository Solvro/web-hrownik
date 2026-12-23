import { and, eq, isNull } from "drizzle-orm";

import type { DatabaseExecutor } from "@/db";
import { db } from "@/db";
import { externalAccount } from "@/db/schema/access";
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

export async function lookupDiscordAccounts(
  typedName: string,
  fullName: string,
  executor: DatabaseExecutor = db,
): Promise<DiscordLookupResult> {
  if (typedName.trim() === "" && fullName.trim() === "") {
    return { exact: null, candidates: [] };
  }
  const accounts = await executor
    .select({
      id: externalAccount.id,
      handle: externalAccount.handle,
      displayName: externalAccount.displayName,
      avatarUrl: externalAccount.avatarUrl,
    })
    .from(externalAccount)
    .where(
      and(
        eq(externalAccount.provider, "discord"),
        isNull(externalAccount.memberId),
        eq(externalAccount.isBot, false),
        eq(externalAccount.disposition, "unmatched"),
      ),
    );
  return matchDiscordAccounts(accounts, typedName, fullName);
}
