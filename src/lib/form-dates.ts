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

/** The club's timezone, which the server also runs in. */
export const CLUB_TIME_ZONE = "Europe/Warsaw";

/**
 * Like `toFormDate`, but independent of the timezone it runs in, for client
 * components: a browser elsewhere would otherwise shift the day.
 */
export function toClubFormDate(date: Date): string {
  // sv-SE formats dates as YYYY-MM-DD.
  return new Intl.DateTimeFormat("sv-SE", { timeZone: CLUB_TIME_ZONE }).format(
    date,
  );
}
