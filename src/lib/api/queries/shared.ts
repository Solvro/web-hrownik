import type { AnyColumn, SQL } from "drizzle-orm";
import { and, ilike, or } from "drizzle-orm";
import * as z from "zod";

export type { Reader } from "@/lib/api/private-data";
export { canReadPrivateMemberData } from "@/lib/api/private-data";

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
