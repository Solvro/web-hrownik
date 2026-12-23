import { describe, expect, it } from "vitest";

import { appNavItems } from "@/components/app-nav-items";
import { filterNavItems } from "@/lib/permissions";

const permissionsWith = (...grants: string[]) => ({
  memberId: "m",
  grants: new Set(grants),
  leadProjectIds: [],
});

const hrefs = (...grants: string[]) =>
  filterNavItems(permissionsWith(...grants), appNavItems).map(
    (item) => item.href,
  );

describe("the budget menu item", () => {
  it("shows for finances:read and for finances:write alone", () => {
    expect(hrefs("finances:read")).toContain("/budget");
    expect(hrefs("finances:write")).toContain("/budget");
  });

  it("stays hidden without a finance grant", () => {
    expect(hrefs()).not.toContain("/budget");
    expect(hrefs("projects:write")).not.toContain("/budget");
  });
});
