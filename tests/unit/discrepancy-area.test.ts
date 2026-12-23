import { describe, expect, it } from "vitest";

import {
  discrepancyArea,
  parseDiscrepancyArea,
} from "@/lib/access/discrepancy-area";

describe("discrepancy areas", () => {
  it("splits GitHub discrepancies by their target", () => {
    const area = (kind: "github_org" | "github_team" | "github_repo") =>
      discrepancyArea({ target: { provider: "github", kind, id: "1" } });

    expect([
      area("github_org"),
      area("github_team"),
      area("github_repo"),
      discrepancyArea({ target: null }),
    ]).toEqual(["org", "teams", "repos", null]);
  });

  it("ignores unknown values from the address", () => {
    expect(parseDiscrepancyArea("teams")).toBe("teams");
    expect(parseDiscrepancyArea("x")).toBeNull();
    expect(parseDiscrepancyArea(["teams"])).toBeNull();
  });
});
