import * as z from "zod";

import { isClubDateTime } from "@/lib/meetings/datetime";
import {
  ACTION_STATUSES,
  MEETING_STATUSES,
  MEETING_TYPES,
  PRESENCES,
} from "@/lib/meetings/labels";
import { optionalFormDateSchema } from "@/lib/schemas/dates";

const optionalText = (max: number) =>
  z.string().trim().max(max).optional().or(z.literal(""));

export const meetingFormSchema = z.object({
  title: z.string().trim().min(2, "Podaj tytuł spotkania").max(160),
  type: z.enum(MEETING_TYPES),
  status: z.enum(MEETING_STATUSES),
  /** "YYYY-MM-DD", Warsaw time. */
  date: z.iso.date("Podaj datę spotkania"),
  /** "HH:mm", Warsaw time. */
  time: z
    .string()
    .trim()
    .regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Podaj godzinę, np. 18:00"),
  summary: optionalText(10_000),
  /** Create form only. */
  attendeeIds: z.array(z.string().trim()).optional(),
  /** Edit form only: when the meeting was last changed as the form opened. */
  loadedUpdatedAt: z.string().trim().optional(),
});

export type MeetingFormValues = z.infer<typeof meetingFormSchema>;

export function meetingDateTime(values: { date: string; time: string }) {
  const value = `${values.date}T${values.time}`;
  if (!isClubDateTime(value)) {
    throw new RangeError("Invalid meeting date and time");
  }
  return value;
}

export const agendaItemFormSchema = z.object({
  title: z.string().trim().min(2, "Podaj tytuł punktu").max(200),
  description: optionalText(5000),
  ownerMemberId: z.string().trim().optional().or(z.literal("")),
  decisionNotes: optionalText(5000),
  needsFollowUp: z.boolean(),
  loadedUpdatedAt: z.string().trim().optional(),
});

export type AgendaItemFormValues = z.infer<typeof agendaItemFormSchema>;

export const actionItemFormSchema = z.object({
  title: z.string().trim().min(2, "Podaj, co jest do zrobienia").max(200),
  description: optionalText(5000),
  ownerMemberId: z.string().trim().min(1, "Wybierz osobę odpowiedzialną"),
  dueAt: optionalFormDateSchema,
  status: z.enum(ACTION_STATUSES),
  agendaItemId: z.string().trim().optional().or(z.literal("")),
  loadedUpdatedAt: z.string().trim().optional(),
});

export type ActionItemFormValues = z.infer<typeof actionItemFormSchema>;

export const presenceEntrySchema = z.object({
  memberId: z.string().trim().min(1),
  presence: z.enum(PRESENCES).nullable(),
});
