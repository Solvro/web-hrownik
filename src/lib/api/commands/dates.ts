import * as z from "zod";

import { db } from "@/db";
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
): void {
  if (typeof date === "string" && date > today()) {
    throw new OperationError(
      "invalid",
      "Data końca nie może być w przyszłości, bo zmiana działa od razu.",
      field,
    );
  }
}

export function assertStartNotInFuture(
  date: string | undefined,
  field = "startedAt",
): void {
  if (date !== undefined && date > today()) {
    throw new OperationError(
      "invalid",
      "Data początku nie może być w przyszłości, bo rola działa od razu po zapisaniu.",
      field,
    );
  }
}

/** A role in an upcoming board term grants nothing until the term starts. */
export async function assertRoleStart(
  date: string | undefined,
  boardTermId: string | null | undefined,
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
  assertStartNotInFuture(date);
}
