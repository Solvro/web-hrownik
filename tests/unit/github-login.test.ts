import { describe, expect, it } from "vitest";

import { normalizeGithubLogin } from "@/lib/integrations/github-members";

describe("normalizeGithubLogin", () => {
  it("lowercases the login", () => {
    expect(normalizeGithubLogin("JanKowalski")).toBe("jankowalski");
  });

  it("trims surrounding whitespace", () => {
    expect(normalizeGithubLogin("  Jan-K \n")).toBe("jan-k");
  });

  it("is idempotent", () => {
    expect(normalizeGithubLogin(normalizeGithubLogin("ABC"))).toBe("abc");
  });
});
