import { describe, expect, it } from "vitest";

import {
  effectivePermission,
  findRepoMismatches,
} from "@/lib/access/providers/github-repos";

const parents = new Map<string, string | null>([
  ["child", "parent"],
  ["parent", null],
  ["other", null],
]);
const expected = (teamId: string, permission: string) => ({
  teamId,
  repoId: "r1",
  repoName: "Solvro/app",
  permission,
});

describe("findRepoMismatches", () => {
  it("reports a missing assignment and a different level", () => {
    const result = findRepoMismatches({
      expected: [expected("other", "push"), expected("child", "maintain")],
      actual: [{ teamId: "child", repoId: "r1", permission: "pull" }],
      parents,
    });

    expect(result.map(({ teamId, own }) => [teamId, own])).toEqual([
      ["other", null],
      ["child", "pull"],
    ]);
  });

  it("accepts a permission inherited from a parent team", () => {
    expect(
      findRepoMismatches({
        expected: [expected("child", "push")],
        actual: [{ teamId: "parent", repoId: "r1", permission: "maintain" }],
        parents,
      }),
    ).toEqual([]);
    expect(
      findRepoMismatches({
        expected: [expected("child", "maintain")],
        actual: [{ teamId: "parent", repoId: "r1", permission: "push" }],
        parents,
      }),
    ).toHaveLength(1);
  });

  it("treats an existing admin assignment as a mismatch to lower", () => {
    const [mismatch] = findRepoMismatches({
      expected: [expected("other", "push")],
      actual: [{ teamId: "other", repoId: "r1", permission: "admin" }],
      parents,
    });

    expect(mismatch).toMatchObject({ own: "admin", permission: "push" });
  });

  it("computes the effective permission as the maximum over the parent chain", () => {
    const actual = new Map([
      ["parent|r1", "triage"],
      ["child|r1", "pull"],
    ]);

    expect(effectivePermission("child", "r1", parents, actual)).toBe("triage");
    expect(effectivePermission("other", "r1", parents, actual)).toBeNull();
  });
});
