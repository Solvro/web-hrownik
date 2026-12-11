import { describe, expect, it } from "vitest";

import { groupDashboardDiscrepancies, pluralPl } from "@/lib/access/dashboard";
import {
  describeMissingIdentity,
  discrepancyLabel,
} from "@/lib/access/describe";
import { mergeMissingIdentity } from "@/lib/access/discrepancies";
import { buildMissingLoginDiscrepancies } from "@/lib/access/providers/github-identity";
import {
  collectMissingLogins,
  readMissingLogins,
  readStoredMissingLogins,
} from "@/lib/access/providers/github-scan";
import type { Discrepancy } from "@/lib/access/types";

import { ORG } from "../fixtures/access";

function discrepancy(overrides: Partial<Discrepancy> = {}): Discrepancy {
  return {
    key: "k",
    kind: "missing_access",
    provider: "github",
    memberId: "m1",
    account: null,
    target: ORG,
    expected: null,
    actual: null,
    operations: [],
    delegatedProjectId: null,
    candidates: [],
    details: null,
    ...overrides,
  };
}

describe("pluralPl", () => {
  const forms = { one: "osoba", few: "osoby", many: "osób" };
  it("picks one, few and many forms", () => {
    expect(pluralPl(1, forms)).toBe("1 osoba");
    expect(pluralPl(2, forms)).toBe("2 osoby");
    expect(pluralPl(5, forms)).toBe("5 osób");
    expect(pluralPl(12, forms)).toBe("12 osób");
    expect(pluralPl(22, forms)).toBe("22 osoby");
    expect(pluralPl(0, forms)).toBe("0 osób");
  });
});

describe("groupDashboardDiscrepancies", () => {
  it("groups into friendly buckets, largest first", () => {
    const groups = groupDashboardDiscrepancies([
      discrepancy({ kind: "missing_identity" }),
      discrepancy({ kind: "missing_identity" }),
      discrepancy({
        kind: "missing_identity",
        details: { reason: "login_not_found" },
      }),
      discrepancy({ kind: "invite_failed" }),
      discrepancy({ kind: "missing_access" }),
      discrepancy({ kind: "missing_access" }),
      discrepancy({ kind: "missing_access" }),
      discrepancy({ kind: "extra_access" }),
      discrepancy({ kind: "direct_repo_access" }),
      discrepancy({ kind: "repo_permission_mismatch" }),
      discrepancy({ kind: "unknown_account" }),
      discrepancy({ kind: "pending_invite" }),
    ]);
    expect(groups).toEqual([
      { label: "4 brakujące dostępy", count: 4 },
      { label: "2 osoby bez powiązanego konta", count: 2 },
      { label: "2 nadmiarowe dostępy", count: 2 },
      { label: "1 login nie istnieje", count: 1 },
      { label: "1 inny poziom dostępu", count: 1 },
      { label: "1 konto spoza HRownika", count: 1 },
      { label: "1 zaproszenie czeka", count: 1 },
    ]);
  });

  it("is empty without discrepancies", () => {
    expect(groupDashboardDiscrepancies([])).toEqual([]);
  });
});

describe("missing GitHub logins", () => {
  it("collects only logins that resolved to null", () => {
    const resolved = new Map<string, unknown>([
      ["ghost", null],
      ["real", { id: 1 }],
    ]);
    expect(
      collectMissingLogins(
        ["Ghost", "ghost", "real", "unlooked", " "],
        resolved,
      ),
    ).toEqual(["ghost"]);
  });

  it("reads missingLogins defensively", () => {
    expect([...readMissingLogins({ missingLogins: ["a", 1, "b"] })]).toEqual([
      "a",
      "b",
    ]);
    expect(readMissingLogins({ missingLogins: "a" }).size).toBe(0);
    expect(readMissingLogins({}).size).toBe(0);
    expect(readMissingLogins(null).size).toBe(0);
  });

  it("tells stored missingLogins from no scan yet", () => {
    expect(readStoredMissingLogins({})).toBeNull();
    expect(readStoredMissingLogins(null)).toBeNull();
    expect(readStoredMissingLogins({ missingLogins: "a" })).toBeNull();
    expect(readStoredMissingLogins({ missingLogins: [] })?.size).toBe(0);
    expect([
      ...(readStoredMissingLogins({ missingLogins: ["a", 1, "b"] }) ?? []),
    ]).toEqual(["a", "b"]);
  });

  it("emits one discrepancy per unlinked member with a missing login", () => {
    const result = buildMissingLoginDiscrepancies({
      members: [
        { id: "m1", login: "Ghost" },
        { id: "m2", login: "ghost2" },
        { id: "m3", login: "fine" },
        { id: "m4", login: "dup" },
      ],
      missingLogins: new Set(["ghost", "ghost2", "dup"]),
      linkedMembers: new Set(["m2"]),
      collidingLogins: new Set(["dup"]),
      rootTarget: ORG,
    });
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      key: "missing_identity|github|m1|-|login_not_found",
      kind: "missing_identity",
      provider: "github",
      memberId: "m1",
      target: ORG,
      operations: [],
      candidates: [],
      details: { reason: "login_not_found", login: "Ghost" },
    });
  });

  it("skips members the board withheld access from", () => {
    expect(
      buildMissingLoginDiscrepancies({
        members: [{ id: "m1", login: "ghost" }],
        missingLogins: new Set(["ghost"]),
        linkedMembers: new Set(),
        skippedMembers: new Set(["m1"]),
        collidingLogins: new Set(),
        rootTarget: ORG,
      }),
    ).toEqual([]);
  });
});

describe("mergeMissingIdentity", () => {
  it("merges the provider discrepancy into the generic one of the same member", () => {
    const generic = discrepancy({
      key: "missing_identity|github|m1|-|-",
      kind: "missing_identity",
      details: { expectedTargets: [ORG] },
    });
    const provider = discrepancy({
      key: "missing_identity|github|m1|-|login_not_found",
      kind: "missing_identity",
      details: { reason: "login_not_found", login: "ghost" },
      candidates: [
        { memberId: "m2", fullName: "Ola", field: "githubUsername" },
      ],
    });
    const merged = mergeMissingIdentity([generic], [provider]);
    expect(merged).toHaveLength(1);
    expect(merged[0]).toMatchObject({
      key: generic.key,
      details: {
        expectedTargets: [ORG],
        reason: "login_not_found",
        login: "ghost",
      },
    });
    expect(merged[0].candidates).toHaveLength(1);
  });

  it("keeps unrelated provider discrepancies", () => {
    const generic = discrepancy({ kind: "missing_identity" });
    const other = discrepancy({ kind: "missing_identity", memberId: "m2" });
    const mismatch = discrepancy({ kind: "repo_permission_mismatch" });
    expect(mergeMissingIdentity([generic], [other, mismatch])).toHaveLength(3);
  });
});

describe("describeMissingIdentity", () => {
  it("explains known reasons", () => {
    expect(
      describeMissingIdentity({ reason: "login_not_found", login: "ghost" }),
    ).toBe(
      "Login @ghost nie istnieje na GitHubie. Popraw go w profilu członka.",
    );
    expect(describeMissingIdentity({ reason: "login_collision" })).toContain(
      "Ten sam login GitHub ma kilka osób",
    );
    expect(
      describeMissingIdentity({ reason: "login_not_found", login: "@ghost" }),
    ).toContain("Login @ghost nie");
    expect(describeMissingIdentity(null)).toBeNull();
  });
});

describe("discrepancyLabel", () => {
  it("names a missing login specifically", () => {
    expect(
      discrepancyLabel({
        kind: "missing_identity",
        details: { reason: "login_not_found", login: "x" },
      }),
    ).toBe("Login nie istnieje");
    expect(discrepancyLabel({ kind: "missing_identity", details: null })).toBe(
      "Brak powiązanego konta",
    );
  });
});
