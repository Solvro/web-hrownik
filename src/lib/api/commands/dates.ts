import * as z from "zod";

import { OperationError } from "@/lib/operation-error";

export function dateInput(description: string) {
  return z.iso
    .date()
    .optional()
    .meta({ description: `${description} Format RRRR-MM-DD.` });
}

/**
 * Any end date counts as "already ended", so a future one would take access
 * away at once instead of on that day.
 */
export function assertNotInFuture(
  date: string | null | undefined,
  now = new Date(),
): void {
  // sv-SE formats dates as YYYY-MM-DD.
  const today = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Europe/Warsaw",
  }).format(now);
  if (typeof date === "string" && date.trim() > today) {
    throw new OperationError(
      "invalid",
      "Data końca nie może być w przyszłości, bo zmiana działa od razu.",
    );
  }
}
