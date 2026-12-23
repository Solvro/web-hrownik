/*
 * Forms and the API exchange days as YYYY-MM-DD. They are stored as midnight
 * in the server's timezone, so production should run with TZ=Europe/Warsaw.
 */

/** A form day as a timestamp; "" or undefined means no date. */
export function parseFormDate(value: string | undefined): Date | null {
  if (value === undefined || value === "") {
    return null;
  }
  return new Date(`${value}T00:00:00`);
}

/** The inverse of `parseFormDate`. */
export function toFormDate(date: Date): string {
  const part = (value: number) => String(value).padStart(2, "0");
  return `${String(date.getFullYear()).padStart(4, "0")}-${part(date.getMonth() + 1)}-${part(date.getDate())}`;
}

export function toOptionalFormDate(date: Date | null): string | null {
  return date === null ? null : toFormDate(date);
}
