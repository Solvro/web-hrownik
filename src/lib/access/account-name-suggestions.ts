import { foldCaseAndDiacritics } from "@/lib/text-matching";

interface MemberOption {
  id: string;
  fullName: string;
}

export interface AccountNameSuggestion extends MemberOption {
  reason: "exact" | "surname" | "similar";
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
    if (name === fullName) {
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
