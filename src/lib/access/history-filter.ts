import * as z from "zod";

/** The person filter of the history pages (`?osoba=`); anything but an id is ignored. */
export function parseHistoryPerson(value?: string) {
  const parsed = z.uuid().safeParse(value);
  return parsed.success ? parsed.data : undefined;
}

export function memberHistoryHref(provider: string, memberId: string) {
  return `/settings/${provider}/history?osoba=${memberId}`;
}
