const MAX_ATTEMPTS = 8;
const MAX_DELAY_STEP_MS = 40;
const SERIALIZATION_FAILURE = "40001";

function sqlState(error: unknown): unknown {
  return typeof error === "object" && error !== null
    ? (error as { code?: unknown }).code
    : undefined;
}

/** drizzle wraps driver errors, keeping the original in `cause`. */
export function isSerializationFailure(error: unknown): boolean {
  return (
    sqlState(error) === SERIALIZATION_FAILURE ||
    sqlState((error as { cause?: unknown } | null)?.cause) ===
      SERIALIZATION_FAILURE
  );
}

/**
 * Re-runs a REPEATABLE READ or SERIALIZABLE transaction that Postgres aborted because of a
 * concurrent write (SQLSTATE 40001). Other errors are rethrown at once.
 */
export async function retryOnSerializationFailure<T>(
  run: () => Promise<T>,
): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await run();
    } catch (error) {
      if (attempt >= MAX_ATTEMPTS || !isSerializationFailure(error)) {
        throw error;
      }
      // Parallel requests that clashed once would clash again in step.
      const delay = Math.random() * MAX_DELAY_STEP_MS * attempt;
      await new Promise((resolve) => {
        setTimeout(resolve, delay);
      });
    }
  }
}
