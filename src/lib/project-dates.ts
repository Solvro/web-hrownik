import { toOptionalFormDate } from "@/lib/form-dates";

/** Stored project start dates are days in the server's timezone. */
export function toProjectStartDate(date: Date | null): string | null {
  return toOptionalFormDate(date);
}

/** The end date only means something while the project is completed. */
export function projectEndDate(row: {
  status: string;
  endedAt: Date | null;
}): Date | null {
  return row.status === "completed" ? row.endedAt : null;
}
