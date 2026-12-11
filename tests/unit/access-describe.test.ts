import { describe, expect, it } from "vitest";

import {
  accessBadge,
  accountName,
  describeOperation,
  describePrecondition,
  executionsNeedAttention,
  isDestructiveOperation,
  isScanStale,
  previewHasChanges,
} from "@/lib/access/describe";
import type { PlannedOperation } from "@/lib/access/types";

import { GUILD, ORG, discordRole, githubTeam } from "../fixtures/access";

const labels = {
  targets: {
    "discord:discord_guild:guild": "KN Solvro",
    "discord:discord_role:backend": "Backend",
    "github:github_team:topwr": "ToPWR Frontend",
  },
};

const account = {
  accountId: "a1",
  externalId: "1",
  handle: "jan",
  displayName: "Jan",
};

function operation(
  overrides: Partial<PlannedOperation> & Pick<PlannedOperation, "kind">,
): PlannedOperation {
  return {
    provider: "discord",
    target: GUILD,
    account,
    memberId: "m1",
    level: null,
    previousLevel: null,
    grantee: null,
    precondition: null,
    requires: "board",
    reasons: [],
    ...overrides,
  };
}

describe("describeOperation", () => {
  it.each<[string, PlannedOperation, string]>([
    [
      "invite link without an account",
      operation({ kind: "invite", account: null }),
      "Utwórz jednorazowy link zaproszenia na serwer Discord „KN Solvro”",
    ],
    [
      "org invite",
      operation({ kind: "invite", provider: "github", target: ORG }),
      "Zaproś do organizacji GitHub „Solvro”",
    ],
    [
      "role grant",
      operation({ kind: "add", target: discordRole("backend") }),
      "Nadaj rolę „Backend”",
    ],
    [
      "role removal",
      operation({ kind: "remove", target: discordRole("backend") }),
      "Odbierz rolę „Backend”",
    ],
    [
      "team with a level",
      operation({
        kind: "add",
        provider: "github",
        target: githubTeam("topwr"),
        level: "maintainer",
      }),
      "Dodaj do zespołu „ToPWR Frontend”, poziom: opiekun (maintainer)",
    ],
    [
      "level change",
      operation({
        kind: "set_level",
        provider: "github",
        target: githubTeam("topwr"),
        previousLevel: "member",
        level: "maintainer",
      }),
      "Zmień poziom w zespole „ToPWR Frontend”: teraz członek, po zmianie opiekun (maintainer)",
    ],
    [
      "server removal",
      operation({ kind: "remove_from_platform" }),
      "Usuń z serwera Discord „KN Solvro”",
    ],
    [
      "unknown target falls back to its id",
      operation({ kind: "add", target: discordRole("x1") }),
      "Nadaj rolę „x1”",
    ],
  ])("%s", (_, input, expected) => {
    expect(describeOperation(input, labels)).toBe(expected);
  });
});

describe("helpers", () => {
  it("marks removals as destructive", () => {
    expect(isDestructiveOperation(operation({ kind: "remove" }))).toBe(true);
    expect(
      isDestructiveOperation(operation({ kind: "remove_from_platform" })),
    ).toBe(true);
    expect(isDestructiveOperation(operation({ kind: "add" }))).toBe(false);
  });

  it("names accounts by handle, then display name", () => {
    expect(accountName(account)).toBe("@jan");
    expect(accountName({ ...account, handle: null })).toBe("Jan");
    expect(accountName(null)).toBe("brak konta");
  });

  it("explains preconditions per platform", () => {
    expect(describePrecondition("awaiting_membership", GUILD)).toBe(
      "Najpierw konto musi dołączyć do serwera.",
    );
    expect(describePrecondition("missing_identity", ORG)).toContain(
      "konta GitHub",
    );
  });

  it("picks the member access badge", () => {
    expect(
      accessBadge({ expected: true, actual: "member", hasException: false }),
    ).toBe("granted");
    expect(
      accessBadge({ expected: true, actual: null, hasException: false }),
    ).toBe("missing");
    expect(
      accessBadge({ expected: false, actual: "member", hasException: false }),
    ).toBe("extra");
    expect(
      accessBadge({ expected: true, actual: "invited", hasException: false }),
    ).toBe("invited");
    expect(
      accessBadge({ expected: false, actual: "member", hasException: true }),
    ).toBe("exception");
  });

  it("treats scans older than a day as stale", () => {
    const now = new Date("2026-06-02T12:00:00Z");
    expect(isScanStale(new Date("2026-06-02T11:48:00Z"), now)).toBe(false);
    expect(isScanStale(new Date("2026-06-01T11:00:00Z"), now)).toBe(true);
    expect(isScanStale(null, now)).toBe(true);
  });

  it("asks for attention on links, failures and queued work", () => {
    const ok = { status: "succeeded" as const, inviteUrl: null };
    expect(executionsNeedAttention([])).toBe(false);
    expect(executionsNeedAttention([{ queued: false, operations: [ok] }])).toBe(
      false,
    );
    expect(
      executionsNeedAttention([
        {
          queued: false,
          operations: [{ ...ok, inviteUrl: "https://discord.gg/x" }],
        },
      ]),
    ).toBe(true);
    expect(
      executionsNeedAttention([
        { queued: false, operations: [{ ...ok, status: "failed" }] },
      ]),
    ).toBe(true);
    expect(executionsNeedAttention([{ queued: true, operations: [] }])).toBe(
      true,
    );
  });

  it("detects previews without changes", () => {
    expect(previewHasChanges({ providers: [] })).toBe(false);
    expect(
      previewHasChanges({ providers: [{ operations: [], blocked: [{}] }] }),
    ).toBe(true);
  });
});
