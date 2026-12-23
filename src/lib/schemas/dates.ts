import * as z from "zod";

/** A date input can be blank, but a provided value must be a real calendar date. */
export const optionalFormDateSchema = z
  .string()
  .trim()
  .pipe(z.iso.date().or(z.literal("")))
  .optional();

export function isFormDateRangeOrdered(
  start: string | undefined,
  end: string | undefined,
): boolean {
  return (
    start === undefined ||
    start === "" ||
    end === undefined ||
    end === "" ||
    start <= end
  );
}
