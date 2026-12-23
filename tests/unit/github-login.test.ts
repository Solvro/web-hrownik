import { describe, expect, it } from "vitest";

import {
  loginFromNoreplyEmail,
  normalizeEmail,
  normalizeGithubLogin,
  resolveCommitAuthor,
} from "@/lib/integrations/github-members";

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

describe("loginFromNoreplyEmail", () => {
  it("extracts the login from the numbered form", () => {
    expect(loginFromNoreplyEmail("123+jan@users.noreply.github.com")).toBe(
      "jan",
    );
  });

  it("extracts the login from the legacy form", () => {
    expect(loginFromNoreplyEmail("jan@users.noreply.github.com")).toBe("jan");
  });

  it("is case-insensitive on the domain", () => {
    expect(loginFromNoreplyEmail(" 1+Jan@USERS.NOREPLY.GITHUB.COM ")).toBe(
      "Jan",
    );
  });

  it("keeps the bot suffix", () => {
    expect(
      loginFromNoreplyEmail("49+dependabot[bot]@users.noreply.github.com"),
    ).toBe("dependabot[bot]");
  });

  it("returns null for other addresses", () => {
    expect(loginFromNoreplyEmail("jan@gmail.com")).toBeNull();
    expect(loginFromNoreplyEmail("")).toBeNull();
  });
});

describe("normalizeEmail", () => {
  it("trims and lowercases", () => {
    expect(normalizeEmail("  Jan.Kowalski@Example.COM \n")).toBe(
      "jan.kowalski@example.com",
    );
  });
});

describe("resolveCommitAuthor", () => {
  it("prefers the username", () => {
    expect(
      resolveCommitAuthor({
        username: "jan",
        name: "Jan K",
        email: "jan@gmail.com",
      }),
    ).toEqual({
      githubLogin: "jan",
      authorName: "Jan K",
      authorEmail: "jan@gmail.com",
      emailKey: "jan@gmail.com",
    });
  });

  it("falls back to the login in a noreply email", () => {
    expect(
      resolveCommitAuthor({
        name: "Jan K",
        email: "1+jan@users.noreply.github.com",
      }).githubLogin,
    ).toBe("jan");
  });

  it("leaves the login empty for a normal email", () => {
    expect(
      resolveCommitAuthor({ name: "Jan K", email: " Jan@Gmail.COM " }),
    ).toEqual({
      githubLogin: null,
      authorName: "Jan K",
      authorEmail: " Jan@Gmail.COM ",
      emailKey: "jan@gmail.com",
    });
  });

  it("handles missing data", () => {
    expect(resolveCommitAuthor({})).toEqual({
      githubLogin: null,
      authorName: null,
      authorEmail: null,
      emailKey: null,
    });
  });
});
