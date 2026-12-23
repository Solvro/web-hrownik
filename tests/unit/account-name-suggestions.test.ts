import { describe, expect, it } from "vitest";

import {
  suggestAccountMembers,
  suggestBulkAccountMembers,
} from "@/lib/access/account-name-suggestions";
import {
  bulkAccountLinkFormSchema,
  bulkAccountLinksSchema,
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
  it("orders review levels before exact matches, keeping account selections attached", () => {
    const result = suggestBulkAccountMembers(
      [
        account("exact", "Łukasz Żółć"),
        account("handle", "nickname", "saved.handle"),
        account("surname", "Kowalski"),
        account("similar", "Kowalskii"),
        account("unknown", "unrelated"),
        account("conflict", "Jan Kowalski"),
      ],
      [
        ...members,
        {
          id: "hint",
          fullName: "Anna Nowak",
          discordHandleHint: "saved.handle",
        },
      ],
      ["exact"],
    );

    expect(
      result.map(({ id, match, memberId }) => ({ id, match, memberId })),
    ).toEqual([
      { id: "conflict", match: "conflict", memberId: "" },
      { id: "unknown", match: "none", memberId: "" },
      { id: "similar", match: "similar", memberId: "" },
      { id: "surname", match: "surname", memberId: "" },
      { id: "handle", match: "account", memberId: "hint" },
      { id: "exact", match: "exact", memberId: "polish" },
    ]);
  });

  it("marks ambiguous names, conflicting hints and duplicate accounts as conflicts", () => {
    const scenarios = [
      {
        accounts: [account("a")],
        members: [...members, { id: "duplicate", fullName: "Jan Kowalski" }],
      },
      {
        accounts: [account("a")],
        members: [
          ...members,
          { id: "hint", fullName: "Anna Nowak", discordHandleHint: "jan.dc" },
        ],
      },
      { accounts: [account("a"), account("b")], members },
    ];
    for (const scenario of scenarios) {
      const result = suggestBulkAccountMembers(
        scenario.accounts,
        scenario.members,
      );
      expect(result).toHaveLength(scenario.accounts.length);
      for (const [index, item] of scenario.accounts.entries()) {
        expect(result[index]).toMatchObject({
          id: item.id,
          match: "conflict",
          memberId: "",
        });
      }
    }
  });

  it("keeps a full name exact when the saved handle points to the same person", () => {
    expect(
      suggestBulkAccountMembers(
        [account("a")],
        [
          {
            id: "exact",
            fullName: "Jan Kowalski",
            discordHandleHint: "jan.dc",
          },
        ],
      )[0],
    ).toMatchObject({ match: "exact", memberId: "exact" });
  });

  it("sorts names alphabetically within a level without changing the source order", () => {
    const accounts = [
      account("z", "Zebra"),
      account("a", "Ala"),
      account("b", "Ala"),
    ];
    expect(
      suggestBulkAccountMembers(accounts, members).map(({ id }) => id),
    ).toEqual(["a", "b", "z"]);
    expect(accounts.map(({ id }) => id)).toEqual(["z", "a", "b"]);
  });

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
      bulkAccountLinkFormSchema.safeParse({
        links: [{ accountId: "a", memberId: "" }],
      }).success,
    ).toBe(true);
    expect(
      bulkAccountLinksSchema.safeParse({
        links: [{ accountId: "a", memberId: "" }],
      }).success,
    ).toBe(false);
  });

  it("rejects duplicate members and duplicate accounts", () => {
    expect(
      bulkAccountLinksSchema.safeParse({
        links: [
          { accountId: "a", memberId: "person" },
          { accountId: "b", memberId: "person" },
        ],
      }).success,
    ).toBe(false);
    expect(
      bulkAccountLinksSchema.safeParse({
        links: [
          { accountId: "a", memberId: "one" },
          { accountId: "a", memberId: "two" },
        ],
      }).success,
    ).toBe(false);
  });
});

describe("bulk GitHub suggestions", () => {
  it("uses GitHub logins independently from Discord hints", () => {
    const result = suggestBulkAccountMembers(
      [account("a", "nickname", "jan-gh")],
      [
        { id: "github", fullName: "Jan Kowalski", githubUsername: " @JAN-GH " },
        { id: "discord", fullName: "Anna Nowak", discordHandleHint: "jan-gh" },
      ],
      [],
      "github",
    );
    expect(result[0]).toMatchObject({ memberId: "github", match: "account" });
    expect(result[0].suggestions.map(({ id }) => id)).toEqual(["github"]);
  });

  it("requires review when a name conflicts with the saved GitHub login", () => {
    const [result] = suggestBulkAccountMembers(
      [account("a", "Jan Kowalski", "anna")],
      [
        { id: "jan", fullName: "Jan Kowalski" },
        { id: "anna", fullName: "Anna Nowak", githubUsername: "anna" },
      ],
      [],
      "github",
    );
    expect(result).toMatchObject({ memberId: "", match: "conflict" });
  });
});
