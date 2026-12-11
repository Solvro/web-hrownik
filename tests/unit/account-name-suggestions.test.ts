import { describe, expect, it } from "vitest";

import {
  suggestAccountMembers,
  suggestBulkAccountMembers,
} from "@/lib/access/account-name-suggestions";
import {
  bulkDiscordLinkFormSchema,
  bulkDiscordLinksSchema,
} from "@/lib/schemas/access";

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

  it("recognizes full names in either order and with annotations", () => {
    for (const name of ["Kowalski Jan", "Jan Kowalski (backend)"]) {
      expect(suggestAccountMembers(name, members)[0]).toMatchObject({
        id: "exact",
        reason: "exact",
      });
    }
  });

  it("keeps surname-only matches as loose suggestions", () => {
    expect(suggestAccountMembers("Kowalski", members)[0].reason).toBe(
      "surname",
    );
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

const account = (
  id: string,
  displayName = "Jan Kowalski",
  handle = "jan.dc",
) => ({ id, displayName, handle });

describe("bulk Discord suggestions", () => {
  it("preselects unique full names, but never surname-only matches", () => {
    expect(suggestBulkAccountMembers([account("a")], members)[0].memberId).toBe(
      "exact",
    );
    expect(
      suggestBulkAccountMembers([account("a", "Kowalski")], members)[0]
        .memberId,
    ).toBe("");
  });

  it("does not preselect two accounts for the same person", () => {
    expect(
      suggestBulkAccountMembers([account("a"), account("b")], members).map(
        ({ memberId }) => memberId,
      ),
    ).toEqual(["", ""]);
  });

  it("leaves identical names and already linked members for review", () => {
    expect(
      suggestBulkAccountMembers(
        [account("a")],
        [...members, { id: "duplicate", fullName: "Jan Kowalski" }],
      )[0].memberId,
    ).toBe("");
    expect(
      suggestBulkAccountMembers([account("a")], members, ["exact"])[0].memberId,
    ).toBe("");
  });

  it("uses stored handles with case, whitespace and @ normalization", () => {
    const withHint = [
      { id: "hint", fullName: "Anna Nowak", discordHandleHint: " @JAN.DC " },
    ];
    const result = suggestBulkAccountMembers(
      [account("a", "nickname")],
      withHint,
    )[0];
    expect(result.memberId).toBe("hint");
    expect(result.suggestions[0].reason).toBe("account");
  });

  it("does not preselect a conflict between a stored handle and full name", () => {
    const result = suggestBulkAccountMembers(
      [account("a")],
      [
        ...members,
        { id: "hint", fullName: "Anna Nowak", discordHandleHint: "jan.dc" },
      ],
    )[0];
    expect(result.memberId).toBe("");
    expect(result.suggestions.map(({ id }) => id)).toContain("hint");
    expect(result.suggestions.map(({ id }) => id)).toContain("exact");
  });

  it("does not resolve duplicate stored handles without review", () => {
    expect(
      suggestBulkAccountMembers(
        [account("a", "nickname")],
        [
          { id: "a", fullName: "Anna Nowak", discordHandleHint: "jan.dc" },
          { id: "b", fullName: "Jan Kowalski", discordHandleHint: "jan.dc" },
        ],
      )[0].memberId,
    ).toBe("");
  });
});

describe("bulk Discord link validation", () => {
  it("allows skipped rows and rejects empty batches", () => {
    expect(
      bulkDiscordLinkFormSchema.safeParse({
        links: [{ accountId: "a", memberId: "" }],
      }).success,
    ).toBe(true);
    expect(
      bulkDiscordLinksSchema.safeParse({
        links: [{ accountId: "a", memberId: "" }],
      }).success,
    ).toBe(false);
  });

  it("rejects duplicate members and duplicate accounts", () => {
    expect(
      bulkDiscordLinksSchema.safeParse({
        links: [
          { accountId: "a", memberId: "person" },
          { accountId: "b", memberId: "person" },
        ],
      }).success,
    ).toBe(false);
    expect(
      bulkDiscordLinksSchema.safeParse({
        links: [
          { accountId: "a", memberId: "one" },
          { accountId: "a", memberId: "two" },
        ],
      }).success,
    ).toBe(false);
  });
});
