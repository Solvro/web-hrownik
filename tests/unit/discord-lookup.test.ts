import { describe, expect, it } from "vitest";

import { matchDiscordAccounts } from "@/lib/access/discord-lookup";
import { parseHistoryPerson } from "@/lib/access/history-filter";

const account = (id: string, handle: string, displayName: string | null) => ({
  id,
  handle,
  displayName,
  avatarUrl: null,
});

const accounts = [
  account("1", "jan.kowalski", "Janek"),
  account("2", "jankowalski99", "Jan Kowalski"),
  account("3", "ania", "Anna Zielińska"),
  account("4", "bot", null),
];

describe("matchDiscordAccounts", () => {
  it("returns the exact username, ignoring @ and case", () => {
    const result = matchDiscordAccounts(accounts, "@Jan.Kowalski");
    expect(result.exact?.id).toBe("1");
    expect(result.candidates.map(({ id }) => id)).not.toContain("1");
  });

  it("gives only hints for a prefix, never an exact match", () => {
    const result = matchDiscordAccounts(accounts, "jan");
    expect(result.exact).toBeNull();
    expect(result.candidates.map(({ id }) => id).toSorted()).toEqual([
      "1",
      "2",
    ]);
  });

  it("uses the full name against nicknames", () => {
    const result = matchDiscordAccounts(accounts, "", "Anna Zielinska");
    expect(result.exact).toBeNull();
    expect(result.candidates.map(({ id }) => id)).toEqual(["3"]);
  });

  it("finds nothing for an unknown name and ignores a single letter", () => {
    expect(matchDiscordAccounts(accounts, "zzz").candidates).toEqual([]);
    expect(matchDiscordAccounts(accounts, "j").candidates).toEqual([]);
  });

  it("does not pick one of two identical usernames", () => {
    const result = matchDiscordAccounts(
      [account("1", "same", null), account("2", "same", null)],
      "same",
    );
    expect(result.exact).toBeNull();
    expect(result.candidates).toHaveLength(2);
  });
});

describe("parseHistoryPerson", () => {
  it("accepts only an id", () => {
    expect(parseHistoryPerson("not-an-id")).toBeUndefined();
    expect(parseHistoryPerson()).toBeUndefined();
    const id = "3f1c2a9e-5b7d-4c1a-9e2f-0a1b2c3d4e5f";
    expect(parseHistoryPerson(id)).toBe(id);
  });
});
