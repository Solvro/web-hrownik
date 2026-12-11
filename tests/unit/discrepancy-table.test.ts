import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { DiscrepancyTable } from "@/components/access/discrepancy-table";
import type { Discrepancy } from "@/lib/access/types";

vi.mock("@/components/access/use-apply-operations", () => ({
  useApplyOperations: () => ({ apply: vi.fn(), pending: false, dialog: null }),
}));

const repo: Discrepancy = {
  key: "repo-permission",
  kind: "repo_permission_mismatch",
  provider: "github",
  memberId: null,
  account: null,
  target: { provider: "github", kind: "github_repo", id: "123" },
  expected: null,
  actual: null,
  operations: [
    {
      provider: "github",
      kind: "set_target_permission",
      target: { provider: "github", kind: "github_repo", id: "123" },
      grantee: { provider: "github", kind: "github_team", id: "456" },
      account: null,
      memberId: null,
      level: null,
      previousLevel: "push",
      precondition: null,
      requires: "board",
      reasons: ["Zespół nie ma już przypisanego repozytorium."],
    },
  ],
  delegatedProjectId: null,
  candidates: [],
  details: { actual: "push", teamLabel: "ToPWR Frontend" },
};

function render(discrepancies: Discrepancy[], canApply = true) {
  return renderToStaticMarkup(
    createElement(DiscrepancyTable, {
      discrepancies,
      labels: { targets: { "github:github_repo:123": "Solvro/web-topwr" } },
      canApply,
    }),
  );
}

describe("discrepancy table", () => {
  it("separates expected/current access and reads repository permissions from provider details", () => {
    const html = render([repo]);
    expect(html).toContain(">Powinno być</th>");
    expect(html).toContain(">Jest</th>");
    expect(html).toContain("brak dostępu");
    expect(html).toContain("dostęp (zapis)");
    expect(html).toContain("ToPWR Frontend");
    expect(html).toContain("Zespół nie ma już przypisanego repozytorium.");
  });

  it("links the repository chip directly to GitHub and keeps the button short", () => {
    const html = render([repo]);
    expect(html).toContain('href="https://github.com/Solvro/web-topwr"');
    expect(html).toContain('data-slot="badge"');
    expect(html).toContain(">Odbierz dostęp do repozytorium</button>");
  });

  it.each(["github", "discord"] as const)(
    "paginates %s discrepancies after 25 rows",
    (provider) => {
      const rows = Array.from({ length: 26 }, (_, index) => ({
        ...repo,
        provider,
        kind: "missing_access" as const,
        target:
          provider === "github"
            ? repo.target
            : { provider, kind: "discord_role" as const, id: "789" },
        key: `row-${index}`,
        memberId: `member-${index}`,
        operations: [],
      }));
      const html = render(rows, false);
      expect(html).toContain('href="/members/member-24"');
      expect(html).not.toContain('href="/members/member-25"');
      expect(html).toContain("Strona 1 z 2");
      expect(html).toContain("Wyniki 1–25 z 26 rozbieżności");
    },
  );

  it("renders an empty read-only table with the correct column span", () => {
    const html = render([], false);
    expect(html).toContain('colSpan="5"');
    expect(html).toContain("Brak rozbieżności.");
    expect(html).not.toContain("Wykonaj sugerowane");
  });
});
