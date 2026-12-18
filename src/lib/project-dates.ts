import { toOptionalFormDate } from "@/lib/form-dates";

/** Stored project start dates are days in the server's timezone. */
export function toProjectStartDate(date: Date | null): string | null {
  return toOptionalFormDate(date);
}
