import { describe, expect, it } from "vitest";

import type { ScannedMembership } from "@/lib/access/providers/types";
import { deduplicateScanMemberships } from "@/lib/access/scan-memberships";

function membership(
  overrides: Partial<ScannedMembership> = {},
): ScannedMembership {
  return {
    accountExternalId: "1",
    targetKind: "github_team",
    targetId: "100",
    state: "member",
    level: "member",
    externalRef: null,
    expiresAt: null,
    detail: null,
    ...overrides,
  };
}

describe("deduplicateScanMemberships", () => {
  it("keeps one row per account, target kind and target id", () => {
    const rows = [
      membership(),
      membership(),
      membership({ accountExternalId: "2" }),
      membership({ targetId: "101" }),
      membership({ targetKind: "github_repo", state: "collaborator" }),
    ];
    expect(deduplicateScanMemberships(rows)).toEqual([
      rows[0],
      rows[2],
      rows[3],
      rows[4],
    ]);
  });

  it.each([false, true])(
    "keeps active membership over invitations (reverse: %s)",
    (reverse) => {
      const active = membership({ level: "maintainer" });
      const rows = [
        active,
        membership({
          state: "invited",
          externalRef: "invite",
          expiresAt: new Date(),
        }),
        membership({ state: "invite_failed", detail: "Zaproszenie wygasło." }),
      ];
      expect(
        deduplicateScanMemberships(reverse ? rows.toReversed() : rows),
      ).toEqual([active]);
    },
  );

  it("prefers a pending invitation over a failed invitation", () => {
    const pending = membership({ state: "invited", externalRef: "new" });
    expect(
      deduplicateScanMemberships([
        pending,
        membership({ state: "invite_failed", externalRef: "old" }),
      ]),
    ).toEqual([pending]);
  });

  it("uses the later role observation without combining stale fields", () => {
    const latest = membership({ level: "member" });
    expect(
      deduplicateScanMemberships([membership({ level: "maintainer" }), latest]),
    ).toEqual([latest]);
  });
});
