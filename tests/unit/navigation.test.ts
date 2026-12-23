import { readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import {
  restoreNavigationHref,
  staticNavigation,
  withDashboard,
} from "@/lib/navigation";

describe("navigation hierarchy", () => {
  it("covers every static app page and links only to existing pages", () => {
    const appDirectory = path.resolve(
      import.meta.dirname,
      "../../src/app/(app)",
    );
    const pages = readdirSync(appDirectory, { recursive: true })
      .map(String)
      .filter((name) => name.endsWith("page.tsx") && !name.includes("["))
      .map((name) => `/${name.replace(/\/?page\.tsx$/, "")}`);
    expect(Object.keys(staticNavigation).toSorted()).toEqual(pages.toSorted());
    for (const [pathname, items] of Object.entries(staticNavigation)) {
      const crumbs = withDashboard(items ?? []);
      expect(crumbs[0].href).toBe("/");
      expect(crumbs.at(-1)?.href).toBe(pathname);
      for (const crumb of crumbs) {
        expect(pages).toContain(crumb.href);
        expect(crumb.label.trim()).not.toBe("");
      }
    }
  });
});

describe("parent return URL", () => {
  it("retains search, sort, filters and pagination on the intended parent", () => {
    const stored =
      "/members?q=Jan&sort=name-desc&section=abc&page=3&pageSize=50";
    expect(restoreNavigationHref("/members", stored)).toBe(stored);
  });

  it.each([
    null,
    "https://example.com/members",
    "//example.com/members",
    String.raw`/\example.com/members`,
    "javascript:alert(1)",
    "/projects?q=Jan",
    "/members/other",
    "members?q=Jan",
  ])("falls back for an invalid or unrelated URL: %s", (stored) => {
    expect(restoreNavigationHref("/members", stored)).toBe("/members");
  });
});
