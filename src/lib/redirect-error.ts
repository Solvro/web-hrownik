/**
 * next/navigation's redirect() (called by actions on success) throws an
 * internal control-flow error that must propagate, not be shown as a
 * failure.
 */
export function isRedirectError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "digest" in error &&
    typeof error.digest === "string" &&
    error.digest.startsWith("NEXT_REDIRECT")
  );
}
