import type { BulkAccountLinkProvider } from "@/lib/schemas/access";
import { foldCaseAndDiacritics } from "@/lib/text-matching";

interface MemberOption {
  id: string;
  fullName: string;
  discordHandleHint?: string | null;
  githubUsername?: string | null;
}

export interface AccountNameSuggestion extends MemberOption {
  reason: "exact" | "surname" | "similar";
}

export type BulkAccountMatch =
  "conflict" | "none" | "similar" | "surname" | "account" | "exact";

const bulkMatchOrder: Record<BulkAccountMatch, number> = {
  conflict: 0,
  none: 1,
  similar: 2,
  surname: 3,
  account: 4,
  exact: 5,
};

function normalizeHandle(value: string | null | undefined) {
  return value?.trim().replace(/^@/u, "").toLowerCase() ?? "";
}

/** Preselect only full names or saved handles unique in both directions. */
export function suggestBulkAccountMembers(
  accounts: readonly {
    id: string;
    displayName: string | null;
    handle?: string | null;
  }[],
  members: readonly MemberOption[],
  linkedMemberIds: readonly string[] = [],
  provider: BulkAccountLinkProvider = "discord",
) {
  const rows = accounts.map((account) => {
    const names = suggestAccountMembers(account.displayName, members);
    const handle = normalizeHandle(account.handle);
    const handles = members.filter(
      (member) =>
        handle !== "" &&
        normalizeHandle(
          provider === "github"
            ? member.githubUsername
            : member.discordHandleHint,
        ) === handle,
    );
    const confident = new Set([
      ...names.filter(({ reason }) => reason === "exact").map(({ id }) => id),
      ...handles.map(({ id }) => id),
    ]);
    const [candidate] = confident;
    const suggestions = [
      ...handles.map((member) => ({ ...member, reason: "account" as const })),
      ...names.filter(({ id }) => !handles.some((member) => member.id === id)),
    ];
    return {
      ...account,
      suggestions,
      match: names.some(
        ({ id, reason }) => id === candidate && reason === "exact",
      )
        ? ("exact" as const)
        : suggestions.length === 0
          ? ("none" as const)
          : suggestions[0].reason,
      memberId:
        confident.size === 1 && !linkedMemberIds.includes(candidate)
          ? candidate
          : "",
    };
  });
  const counts = new Map<string, number>();
  for (const { memberId } of rows) {
    if (memberId !== "") {
      counts.set(memberId, (counts.get(memberId) ?? 0) + 1);
    }
  }
  return rows
    .map((row) => {
      const memberId = counts.get(row.memberId) === 1 ? row.memberId : "";
      return {
        ...row,
        memberId,
        match:
          memberId === "" && (row.match === "exact" || row.match === "account")
            ? ("conflict" as const)
            : row.match,
      };
    })
    .toSorted(
      (left, right) =>
        bulkMatchOrder[left.match] - bulkMatchOrder[right.match] ||
        (left.displayName ?? left.handle ?? "").localeCompare(
          right.displayName ?? right.handle ?? "",
          "pl",
        ) ||
        left.id.localeCompare(right.id),
    );
}

function words(value: string): string[] {
  return foldCaseAndDiacritics(value).match(/\p{L}+/gu) ?? [];
}

/** Levenshtein distance; used only for suggestions, never automatic linking. */
function distance(left: string, right: string): number {
  // Inputs contain only letters after diacritic folding, so code points are sufficient.
  // eslint-disable-next-line @typescript-eslint/no-misused-spread
  const rightCharacters = [...right];
  let previous = Array.from(
    { length: rightCharacters.length + 1 },
    (_, index) => index,
  );
  // eslint-disable-next-line @typescript-eslint/no-misused-spread
  for (const [leftIndex, leftCharacter] of [...left].entries()) {
    const current = [leftIndex + 1];
    for (const [rightIndex, rightCharacter] of rightCharacters.entries()) {
      current.push(
        Math.min(
          current[rightIndex] + 1,
          previous[rightIndex + 1] + 1,
          previous[rightIndex] + (leftCharacter === rightCharacter ? 0 : 1),
        ),
      );
    }
    previous = current;
  }
  return previous[rightCharacters.length];
}

/** Rank the server display name ahead of looser surname/typo suggestions. */
export function suggestAccountMembers(
  displayName: string | null,
  members: readonly MemberOption[],
): AccountNameSuggestion[] {
  const nameWords = words(displayName ?? "");
  if (nameWords.length === 0) {
    return [];
  }
  const name = nameWords.join(" ");
  const results: (AccountNameSuggestion & { rank: number })[] = [];
  for (const member of members) {
    const memberWords = words(member.fullName);
    const fullName = memberWords.join(" ");
    const surname = memberWords.at(-1);
    if (
      name === fullName ||
      (memberWords.length >= 2 &&
        memberWords.every((word) => nameWords.includes(word)))
    ) {
      results.push({ ...member, reason: "exact", rank: 0 });
    } else if (surname !== undefined && nameWords.includes(surname)) {
      results.push({ ...member, reason: "surname", rank: 1 });
    } else if (
      surname !== undefined &&
      surname.length >= 5 &&
      nameWords.some((word) => word.length >= 5 && distance(word, surname) <= 1)
    ) {
      results.push({ ...member, reason: "similar", rank: 2 });
    }
  }
  return results.toSorted(
    (left, right) =>
      left.rank - right.rank ||
      left.fullName.localeCompare(right.fullName, "pl"),
  );
}
