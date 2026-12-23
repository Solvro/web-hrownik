import { describe, expect, it } from "vitest";

import { suggestRecruitmentEdition } from "@/lib/member-import/edition";

describe("suggestRecruitmentEdition", () => {
  it.each([
    ["2026-08-01", "Rekrutacja 2026 Zima"],
    ["2026-11-30", "Rekrutacja 2026 Zima"],
    ["2026-12-31", "Rekrutacja 2026 Zima"],
    ["2027-01-31", "Rekrutacja 2026 Zima"],
    ["2027-02-01", "Rekrutacja 2027 Lato"],
    ["2027-07-31", "Rekrutacja 2027 Lato"],
  ])("suggests the edition for %s", (date, edition) => {
    expect(suggestRecruitmentEdition(date)).toBe(edition);
  });
});
