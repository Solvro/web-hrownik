const OFFSET_PATTERN = /GMT([+-])(\d{2}):(\d{2})/u;

function offsetMinutes(at: Date, timeZone: string): number {
  const name = new Intl.DateTimeFormat("en-US", {
    timeZone,
    timeZoneName: "longOffset",
  })
    .formatToParts(at)
    .find((part) => part.type === "timeZoneName")?.value;
  // "GMT" alone means UTC.
  const [, sign = "+", hours = "0", minutes = "0"] =
    OFFSET_PATTERN.exec(name ?? "") ?? [];
  const total = Number(hours) * 60 + Number(minutes);
  return sign === "-" ? -total : total;
}

/**
 * An exception „ważny do 2026-06-30" lasts until the end of that day in
 * Poland, wherever the server runs.
 */
export function exceptionExpiry(date: string): Date {
  const endOfDayUtc = new Date(`${date}T23:59:59.999Z`);
  return new Date(
    endOfDayUtc.getTime() -
      offsetMinutes(endOfDayUtc, "Europe/Warsaw") * 60_000,
  );
}
