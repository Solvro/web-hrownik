import { describe, expect, it } from "vitest";

import { isDefaultBranchPush } from "@/lib/integrations/github-push";

function push(ref: string, defaultBranch = "main", deleted = false) {
  return { ref, deleted, repository: { default_branch: defaultBranch } };
}

describe("isDefaultBranchPush", () => {
  it("accepts a push to the default branch", () => {
    expect(isDefaultBranchPush(push("refs/heads/main"))).toBe(true);
  });

  it("accepts the push that creates the default branch", () => {
    expect(
      isDefaultBranchPush({
        ref: "refs/heads/main",
        created: true,
        deleted: false,
        repository: { default_branch: "main" },
      }),
    ).toBe(true);
  });

  it("rejects a push to another branch", () => {
    expect(isDefaultBranchPush(push("refs/heads/feature/x"))).toBe(false);
  });

  it("rejects a tag push", () => {
    expect(isDefaultBranchPush(push("refs/tags/v1"))).toBe(false);
    expect(isDefaultBranchPush(push("refs/tags/main"))).toBe(false);
  });

  it("rejects a deleted default branch push", () => {
    expect(isDefaultBranchPush(push("refs/heads/main", "main", true))).toBe(
      false,
    );
  });

  it("supports non-main default branches", () => {
    expect(isDefaultBranchPush(push("refs/heads/master", "master"))).toBe(true);
    expect(isDefaultBranchPush(push("refs/heads/develop", "develop"))).toBe(
      true,
    );
    expect(isDefaultBranchPush(push("refs/heads/main", "develop"))).toBe(false);
  });
});
