import type { AnyColumn, SQL } from "drizzle-orm";
import { and, ilike, or } from "drizzle-orm";
import * as z from "zod";

import type { Actor } from "@/lib/actor";
import type { AuthenticatedApiKey } from "@/lib/api/authenticate";
import { can } from "@/lib/permissions";

/** Who is reading. Every query gets it, so private fields can't be forgotten. */
export interface Reader {
  key: AuthenticatedApiKey;
  actor: Actor;
}

/**
 * E-mails, HR notes and student data. Keys issued as read-only never had
 * them in the REST API, so they need a write key whose owner manages members.
 */
export function canReadPrivateMemberData({ key, actor }: Reader): boolean {
  return key.access === "write" && can(actor.permissions, "members", "write");
}

export const pageInput = {
  limit: z
    .int()
    .min(1)
    .max(100)
    .default(25)
    .meta({ description: "Ile wyników zwrócić." }),
  offset: z
    .int()
    .min(0)
    .max(1_000_000)
    .default(0)
    .meta({ description: "Ile wyników pominąć." }),
};

export const searchInputSchema = z.string().trim().max(200).optional().meta({
  description:
    "Szukany tekst. Kolejność słów i wielkość liter nie mają znaczenia, polskie znaki mają.",
});

/** Each word has to appear in at least one of the columns. */
export function matchesWords(
  query: string | undefined,
  columns: readonly AnyColumn[],
): SQL | undefined {
  const words = (query ?? "").split(/\s+/u).filter((word) => word !== "");
  return and(
    ...words.map((word) => {
      const pattern = `%${word.replaceAll(/[\\%_]/gu, String.raw`\$&`)}%`;
      return or(...columns.map((column) => ilike(column, pattern)));
    }),
  );
}

/** The calendar day `parseFormDate` would read back as the same date. */
export function toCalendarDay(date: Date): string {
  const year = String(date.getFullYear()).padStart(4, "0");
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function toOptionalCalendarDay(date: Date | null): string | null {
  return date === null ? null : toCalendarDay(date);
}
