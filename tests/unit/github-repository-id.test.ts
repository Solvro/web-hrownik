import { describe, expect, it } from "vitest";

import { isRepositoryRegistered } from "@/lib/github-repository-id";

describe("repository ownership in selectors", () => {
  const repo = { id: 42, fullName: "Solvro/current" };
  it("hides registered IDs even when the stored name is stale", () => {
    expect(
      isRepositoryRegistered(repo, [
        { githubRepoId: "42", githubRepoFullName: "Solvro/old" },
      ]),
    ).toBe(true);
  });
  it("hides legacy ownership by canonical name, ignoring case", () => {
    expect(
      isRepositoryRegistered(repo, [
        { githubRepoId: "0", githubRepoFullName: "solvro/CURRENT" },
      ]),
    ).toBe(true);
  });
  it("does not treat a reused name on a different known ID as ownership", () => {
    expect(
      isRepositoryRegistered(repo, [
        { githubRepoId: "99", githubRepoFullName: repo.fullName },
      ]),
    ).toBe(false);
  });
});
