export function toProjectStartDate(date: Date | null): string | null {
  if (date === null) {
    return null;
  }

  // Interpret stored project start dates in the server's local timezone.
  const localTime = date.getTime() - date.getTimezoneOffset() * 60_000;
  return new Date(localTime).toISOString().slice(0, 10);
}
