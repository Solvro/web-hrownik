import * as z from "zod";

/** The history page of a platform. */
export function historyHref(provider: string) {
  // Route segments use dashes: `google_drive` lives at `google-drive`.
  return `/settings/${provider.replaceAll("_", "-")}/history`;
}

/** The person filter of the history pages (`?osoba=`); anything but an id is ignored. */
export function parseHistoryPerson(value?: string) {
  const parsed = z.uuid().safeParse(value);
  return parsed.success ? parsed.data : undefined;
}

export function memberHistoryHref(provider: string, memberId: string) {
  return `${historyHref(provider)}?osoba=${memberId}`;
}
