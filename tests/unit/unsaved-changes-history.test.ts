import { describe, expect, it } from "vitest";

import {
  getUnsavedChangesPopAction,
  isUnsavedChangesSentinel,
  unsavedChangesSentinelKey,
  withUnsavedChangesSentinel,
} from "@/lib/unsaved-changes-history";

describe("unsaved changes history marker", () => {
  it.each([
    [false, false, "ignore"],
    [false, true, "skip-clean-sentinel"],
    [true, false, "restore-and-confirm"],
    [true, true, "restore-and-confirm"],
  ] as const)(
    "chooses the popstate action for armed=%s and sentinel=%s",
    (armed, hasSentinel, action) => {
      expect(getUnsavedChangesPopAction(armed, hasSentinel)).toBe(action);
    },
  );

  it("does not leave when moving forward onto a clean sentinel", () => {
    expect(getUnsavedChangesPopAction(false, true, true)).toBe("ignore");
  });

  it("recognizes only the guard's own marker", () => {
    expect(isUnsavedChangesSentinel(null)).toBe(false);
    expect(isUnsavedChangesSentinel({})).toBe(false);
    expect(
      isUnsavedChangesSentinel({ [unsavedChangesSentinelKey]: false }),
    ).toBe(false);
    expect(
      isUnsavedChangesSentinel({ [unsavedChangesSentinelKey]: true }),
    ).toBe(true);
  });

  it("preserves Next's history state when marking a sentinel", () => {
    const nextState = { __NA: true, tree: ["app", "dashboard"] };
    const marked = withUnsavedChangesSentinel(nextState);

    expect(marked).toEqual({
      ...nextState,
      [unsavedChangesSentinelKey]: true,
    });
    expect(nextState).toEqual({ __NA: true, tree: ["app", "dashboard"] });
  });

  it("creates a usable marker for null and primitive history state", () => {
    expect(withUnsavedChangesSentinel(null)).toEqual({
      [unsavedChangesSentinelKey]: true,
    });
    expect(withUnsavedChangesSentinel("next-state")).toEqual({
      [unsavedChangesSentinelKey]: true,
    });
  });
});
