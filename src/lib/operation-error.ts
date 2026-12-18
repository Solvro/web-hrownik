export type OperationErrorCode =
  "forbidden" | "not_found" | "conflict" | "invalid";

/**
 * An intentional refusal with a Polish, user-facing message. The code lets the
 * API pick a status; the UI shows the message through `describeActionError`.
 */
export class OperationError extends Error {
  readonly code: OperationErrorCode;
  /** The input field the refusal is about, when there is one. */
  readonly field: string | undefined;

  constructor(code: OperationErrorCode, message: string, field?: string) {
    super(message);
    this.name = "OperationError";
    this.code = code;
    this.field = field;
  }
}
