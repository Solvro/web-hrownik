import { CLUB_TIME_ZONE, toClubFormDate } from "@/lib/form-dates";

/*
 * Meeting times are wall-clock times in Europe/Warsaw, whatever zone the
 * server or the browser runs in, and survive the DST changes.
 */

const parts = new Intl.DateTimeFormat("en-GB", {
  timeZone: CLUB_TIME_ZONE,
  hourCycle: "h23",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});

function clubParts(date: Date): Record<string, number> {
  const result: Record<string, number> = {};
  for (const { type, value } of parts.formatToParts(date)) {
    result[type] = Number(value);
  }
  return result;
}

/** Warsaw's offset from UTC at that instant, in milliseconds. */
function offsetAt(instant: number): number {
  const p = clubParts(new Date(instant));
  const asUtc = Date.UTC(
    p.year,
    p.month - 1,
    p.day,
    p.hour,
    p.minute,
    p.second,
  );
  return asUtc - Math.floor(instant / 1000) * 1000;
}

const dateTimePattern = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/;

/** True for "YYYY-MM-DDTHH:mm" that is a real calendar date and time. */
export function isClubDateTime(value: string): boolean {
  const match = dateTimePattern.exec(value);
  if (match === null) {
    return false;
  }
  const [year, month, day, hour, minute] = match.slice(1).map(Number);
  const check = new Date(Date.UTC(year, month - 1, day, hour, minute));
  return (
    check.getUTCFullYear() === year &&
    check.getUTCMonth() === month - 1 &&
    check.getUTCDate() === day &&
    hour < 24 &&
    minute < 60
  );
}

/**
 * "YYYY-MM-DDTHH:mm" in Warsaw as an instant. A time skipped by the spring
 * change moves forward (02:30 becomes 03:30); one repeated in autumn is the
 * second occurrence.
 */
export function parseClubDateTime(value: string): Date {
  if (!isClubDateTime(value)) {
    throw new RangeError("Invalid meeting date and time");
  }
  const match = dateTimePattern.exec(value) ?? [];
  const [year, month, day, hour, minute] = match.slice(1).map(Number);
  const guess = Date.UTC(year, month - 1, day, hour, minute);
  const first = guess - offsetAt(guess);
  return new Date(guess - offsetAt(first));
}

/** The inverse of `parseClubDateTime`, for date and time inputs. */
export function toClubDateTimeInput(date: Date): string {
  const p = clubParts(date);
  const two = (n: number) => String(n).padStart(2, "0");
  return `${String(p.year).padStart(4, "0")}-${two(p.month)}-${two(p.day)}T${two(p.hour)}:${two(p.minute)}`;
}

const display = new Intl.DateTimeFormat("pl-PL", {
  timeZone: CLUB_TIME_ZONE,
  weekday: "short",
  day: "numeric",
  month: "long",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});

export function formatMeetingDateTime(date: Date): string {
  return display.format(date);
}

const displayDay = new Intl.DateTimeFormat("pl-PL", {
  timeZone: CLUB_TIME_ZONE,
  day: "numeric",
  month: "long",
  year: "numeric",
});

export function formatMeetingDay(date: Date): string {
  return displayDay.format(date);
}

/** An open action item is overdue the day after its due day. */
export function isActionItemOverdue(
  item: { dueAt: Date | null; status: string },
  now: Date,
): boolean {
  return (
    item.status === "open" &&
    item.dueAt !== null &&
    toClubFormDate(item.dueAt) < toClubFormDate(now)
  );
}
