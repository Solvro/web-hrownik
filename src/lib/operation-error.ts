export type OperationErrorCode =
  "forbidden" | "not_found" | "conflict" | "invalid";

const DIGEST_PREFIX = "HROWNIK_REFUSAL:";

/**
 * An intentional refusal with a Polish, user-facing message. The code lets the
 * API pick a status; the UI shows the message through `describeActionError`.
 */
export class OperationError extends Error {
  readonly code: OperationErrorCode;
  /** The input field the refusal is about, when there is one. */
  readonly field: string | undefined;
  /**
   * In production Next strips the message of an error thrown by a server
   * action, but keeps its digest, so the refusal travels there.
   */
  readonly digest: string;

  constructor(code: OperationErrorCode, message: string, field?: string) {
    super(message);
    this.name = "OperationError";
    this.code = code;
    this.field = field;
    this.digest = `${DIGEST_PREFIX}${message}`;
  }
}

/** The refusal's text on either side of a server action; null for other errors. */
export function refusalMessage(error: unknown): string | null {
  const digest = (error as { digest?: unknown } | null | undefined)?.digest;
  return typeof digest === "string" && digest.startsWith(DIGEST_PREFIX)
    ? digest.slice(DIGEST_PREFIX.length)
    : null;
}
