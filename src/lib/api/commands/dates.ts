import * as z from "zod";

import { db } from "@/db";
import { toFormDate } from "@/lib/form-dates";
import { OperationError } from "@/lib/operation-error";
import { isUpcomingTerm, snapshot } from "@/lib/roles/hierarchy";

const EARLIEST_DATE = "1900-01-01";

export function dateInput(description: string) {
  return z.iso
    .date()
    .refine((value) => value >= EARLIEST_DATE, {
      error: "Podaj datę nie wcześniejszą niż 1900-01-01.",
    })
    .optional()
    .meta({ description: `${description} Format RRRR-MM-DD.` });
}

/** The club's current day, whatever timezone the server runs in. */
export function today(now = new Date()): string {
  // sv-SE formats dates as YYYY-MM-DD.
  return new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Europe/Warsaw",
  }).format(now);
}

/**
 * Roles and memberships work from the moment they are saved until they have
 * any end date. A future date would therefore act at once, not on that day.
 */
export function assertEndNotInFuture(
  date: string | null | undefined,
  field = "endedAt",
  message = "Data końca nie może być w przyszłości, bo zmiana działa od razu.",
): void {
  if (typeof date === "string" && date > today()) {
    throw new OperationError("invalid", message, field);
  }
}

export function assertStartNotInFuture(
  date: string | undefined,
  field = "startedAt",
  message = "Data początku nie może być w przyszłości, bo rola działa od razu po zapisaniu.",
): void {
  if (date !== undefined && date > today()) {
    throw new OperationError("invalid", message, field);
  }
}

/** A role in an upcoming board term grants nothing until the term starts. */
export async function assertRoleStart(
  date: string | undefined,
  boardTermId: string | null | undefined,
  field = "startedAt",
): Promise<void> {
  if (date === undefined || date <= today()) {
    return;
  }
  if (boardTermId != null) {
    const upcoming = await db.transaction(
      async (tx) => isUpcomingTerm(await snapshot(tx), boardTermId, new Date()),
      { isolationLevel: "repeatable read", accessMode: "read only" },
    );
    if (upcoming) {
      return;
    }
  }
  assertStartNotInFuture(date, field);
}

/**
 * Where a new role starts when no date is given: today, or the first day of
 * an upcoming board term, so the next board's history starts with its term.
 */
export async function defaultRoleStart(
  boardTermId: string | null | undefined,
): Promise<string> {
  if (boardTermId == null) {
    return today();
  }
  return db.transaction(
    async (tx) => {
      const state = await snapshot(tx);
      const term = state.terms.find(({ id }) => id === boardTermId);
      return term?.startsAt != null &&
        isUpcomingTerm(state, boardTermId, new Date())
        ? toFormDate(term.startsAt)
        : today();
    },
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );
}
