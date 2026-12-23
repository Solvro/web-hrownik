import { describe, expect, it } from "vitest";

import { isBotLogin } from "@/lib/github-login";

describe("isBotLogin", () => {
  it("treats only logins ending in [bot] as bots", () => {
    expect(isBotLogin("dependabot[bot]")).toBe(true);
    expect(isBotLogin("renovate[BOT]")).toBe(true);
    expect(isBotLogin("abbott")).toBe(false);
    expect(isBotLogin("bot")).toBe(false);
    expect(isBotLogin("")).toBe(false);
  });
});
