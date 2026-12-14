/**
 * Private history-state marker used by UnsavedChangesGuard.
 *
 * Keeping the marker in history.state lets a guard remounting on the same
 * route recognize the existing sentinel instead of pushing another same-URL
 * entry. The rest of Next's history state is deliberately preserved.
 */
export const unsavedChangesSentinelKey =
  "__hrownik_unsaved_changes_sentinel" as const;

export type UnsavedChangesPopAction =
  "ignore" | "skip-clean-sentinel" | "restore-and-confirm";

/**
 * Decides what a popstate handler should do for the current guard state.
 * Keeping this decision pure makes the clean-sentinel regression testable
 * without pretending to own a browser history stack in a unit test.
 */
export function getUnsavedChangesPopAction(
  armed: boolean,
  hasSentinel: boolean,
  landedOnSentinel = false,
): UnsavedChangesPopAction {
  if (!armed) {
    // Moving forward onto our own sentinel is not a request to leave.
    return hasSentinel && !landedOnSentinel ? "skip-clean-sentinel" : "ignore";
  }
  return "restore-and-confirm";
}

export function isUnsavedChangesSentinel(state: unknown): boolean {
  return (
    typeof state === "object" &&
    state !== null &&
    (state as Record<string, unknown>)[unsavedChangesSentinelKey] === true
  );
}

export function withUnsavedChangesSentinel(state: unknown): object {
  if (typeof state === "object" && state !== null) {
    return {
      ...(state as Record<string, unknown>),
      [unsavedChangesSentinelKey]: true,
    };
  }
  return { [unsavedChangesSentinelKey]: true };
}
