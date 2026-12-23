import { describe, expect, it } from "vitest";

import { sortBoardAssignments } from "@/lib/boards/sort-board-members";

function assignment(fullName: string, role: string) {
  return { member: { fullName }, roleDefinition: { name: role } };
}

describe("sortBoardAssignments", () => {
  it("puts the president first, then vice-presidents by surname", () => {
    const sorted = sortBoardAssignments([
      assignment("Zofia Adamska", "sekretarz"),
      assignment("Jan Żak", "wiceprezes"),
      assignment("Anna Nowak", "wiceprezes ds. technologii"),
      assignment("Piotr Zieliński", "prezes"),
      assignment("Ewa Łukasik", "wiceprezes"),
      assignment("Adam Kowalski", "wiceprezes"),
    ]);

    expect(sorted.map((item) => item.member.fullName)).toEqual([
      "Piotr Zieliński",
      "Adam Kowalski",
      "Ewa Łukasik",
      "Anna Nowak",
      "Jan Żak",
      "Zofia Adamska",
    ]);
  });

  it("falls back to the full name when surnames match", () => {
    const sorted = sortBoardAssignments([
      assignment("Tomasz Nowak", "wiceprezes"),
      assignment("Anna Nowak", "wiceprezes"),
    ]);

    expect(sorted.map((item) => item.member.fullName)).toEqual([
      "Anna Nowak",
      "Tomasz Nowak",
    ]);
  });
});
