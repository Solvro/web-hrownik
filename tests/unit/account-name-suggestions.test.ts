import { describe, expect, it } from "vitest";

import { suggestAccountMembers } from "@/lib/access/account-name-suggestions";

const members = [
  { id: "other", fullName: "Adam Nowak" },
  { id: "surname", fullName: "Anna Kowalska" },
  { id: "typo", fullName: "Jan Kowalsky" },
  { id: "exact", fullName: "Jan Kowalski" },
  { id: "same-surname", fullName: "Adam Kowalski" },
  { id: "polish", fullName: "Łukasz Żółć" },
];

describe("suggestAccountMembers", () => {
  it("puts the full name before surname matches and spelling suggestions", () => {
    expect(suggestAccountMembers("Jan Kowalski", members)).toMatchObject([
      { id: "exact", reason: "exact" },
      { id: "same-surname", reason: "surname" },
      { id: "surname", reason: "similar" },
      { id: "typo", reason: "similar" },
    ]);
  });

  it("ignores case, diacritics and extra whitespace", () => {
    expect(suggestAccountMembers("  LUKASZ   zolc ", members)).toMatchObject([
      { id: "polish", reason: "exact" },
    ]);
  });

  it("handles surname-first names, annotations and surnames on their own", () => {
    for (const name of ["Kowalski Jan", "Jan Kowalski (backend)", "Kowalski"]) {
      expect(suggestAccountMembers(name, members)[0]).toMatchObject({
        id: "same-surname",
        reason: "surname",
      });
    }
  });

  it("preserves ambiguous exact matches for the user to choose", () => {
    expect(
      suggestAccountMembers("Jan Kowalski", [
        members[3],
        { id: "duplicate", fullName: "Jan Kowalski" },
      ]),
    ).toHaveLength(2);
  });

  it.each([null, "", "  ", "1234", "unrelated_nickname", "Jan", "Kot"])(
    "does not suggest people for an empty or unrelated nickname: %s",
    (name) => {
      expect(suggestAccountMembers(name, members)).toEqual([]);
    },
  );
});
