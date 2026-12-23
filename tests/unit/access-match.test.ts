import { describe, expect, it } from "vitest";

import type { MatchableMember } from "@/lib/access/match";
import {
  findAuthoritativeMatch,
  findMatchCandidates,
} from "@/lib/access/match";
import type { MatchHint } from "@/lib/access/types";
import { normalizeDiscord } from "@/lib/member-import/normalize";

const members: MatchableMember[] = [
  {
    id: "jan",
    fullName: "Jan Kowalski",
    githubUsername: "JanKowalski",
    discordHandle: "@Jan.Kowalski",
    emails: ["jan@student.pwr.edu.pl"],
  },
  {
    id: "lukasz",
    fullName: "Łukasz Żółć",
    githubUsername: null,
    emails: [],
  },
  {
    id: "jan2",
    fullName: "Jan  Kowalski",
    githubUsername: "jan-k",
    emails: [],
  },
];

const hint = (
  field: MatchHint["field"],
  value: string,
  authoritative = false,
): MatchHint => ({ field, value, authoritative });

describe("findMatchCandidates", () => {
  it.each<[string, MatchHint[], string[]]>([
    ["login, any casing", [hint("githubUsername", "jankowalski")], ["jan"]],
    ["e-mail", [hint("email", "JAN@student.pwr.edu.pl")], ["jan"]],
    [
      "Discord name, ignoring the @ and casing",
      [hint("discordHandle", "jan.kowalski")],
      ["jan"],
    ],
    ["Discord name of no one", [hint("discordHandle", "ktos")], []],
    ["name without diacritics", [hint("fullName", "lukasz zolc")], ["lukasz"]],
    [
      "name shared by two members",
      [hint("fullName", "jan kowalski")],
      ["jan", "jan2"],
    ],
    ["no match", [hint("githubUsername", "someone")], []],
    ["empty value", [hint("githubUsername", "  ")], []],
    [
      "each member once",
      [hint("githubUsername", "JanKowalski"), hint("fullName", "Jan Kowalski")],
      ["jan", "jan2"],
    ],
  ])("%s", (_name, hints, expected) => {
    expect(
      findMatchCandidates(hints, members).map(({ memberId }) => memberId),
    ).toEqual(expected);
  });
});

describe("findAuthoritativeMatch", () => {
  it.each<[string, MatchHint[], string | null]>([
    ["unique login", [hint("githubUsername", "JANKOWALSKI", true)], "jan"],
    ["non-authoritative hint", [hint("githubUsername", "JanKowalski")], null],
    ["stored Discord id", [hint("discordHandle", "JAN.kowalski", true)], "jan"],
    ["ambiguous", [hint("fullName", "Jan Kowalski", true)], null],
    ["no member", [hint("email", "nobody@example.com", true)], null],
  ])("%s", (_name, hints, expected) => {
    expect(findAuthoritativeMatch(hints, members)).toBe(expected);
  });
});

describe("discord profile links", () => {
  it("normalise to an id that links authoritatively", () => {
    const id = normalizeDiscord("https://discord.com/users/123456789012345678");
    const candidates: MatchableMember[] = [
      {
        id: "m",
        fullName: "Jan",
        githubUsername: null,
        discordHandle: id,
        emails: [],
      },
    ];

    expect(
      findAuthoritativeMatch(
        [hint("discordHandle", "123456789012345678", true)],
        candidates,
      ),
    ).toBe("m");
    // The same digits as a mere username only propose the member.
    expect(
      findAuthoritativeMatch(
        [hint("discordHandle", "123456789012345678")],
        candidates,
      ),
    ).toBeNull();
  });
});
