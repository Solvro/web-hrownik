import { OperationError } from "@/lib/operation-error";

export function isNotFound(error: unknown): boolean {
  return error instanceof OperationError && error.code === "not_found";
}
