import { describe, expect, it } from "vitest";

import {
  isOutsideOrg,
  statusForRepositoryAction,
} from "@/lib/integrations/github-repositories";

describe("isOutsideOrg", () => {
  it("compares the owner case-insensitively", () => {
    expect(isOutsideOrg("Solvro/app", "solvro")).toBe(false);
    expect(isOutsideOrg("someone/app", "Solvro")).toBe(true);
  });

  it("never flags a repository when no org is configured", () => {
    expect(isOutsideOrg("someone/app")).toBe(false);
  });
});

describe("statusForRepositoryAction", () => {
  it("maps lifecycle actions to statuses", () => {
    expect(statusForRepositoryAction("deleted", "o/r", "o", false)).toBe(
      "deleted",
    );
    expect(statusForRepositoryAction("archived", "o/r", "o", false)).toBe(
      "archived",
    );
    expect(statusForRepositoryAction("unarchived", "o/r", "o", false)).toBe(
      "active",
    );
  });

  it("marks a transfer out of the org as transferred", () => {
    expect(statusForRepositoryAction("transferred", "x/r", "o", false)).toBe(
      "transferred",
    );
    expect(statusForRepositoryAction("transferred", "o/r", "o", false)).toBe(
      "active",
    );
  });

  it("keeps an archived repository archived when it is transferred within the org", () => {
    expect(statusForRepositoryAction("transferred", "o/r", "o", true)).toBe(
      "archived",
    );
  });

  it("ignores actions that don't change the status", () => {
    expect(statusForRepositoryAction("renamed", "o/r", "o", false)).toBeNull();
    expect(statusForRepositoryAction("edited", "o/r", "o", false)).toBeNull();
  });
});
