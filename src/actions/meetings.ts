"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { requireCurrentActor } from "@/lib/current-actor";
import type { ActionStatus, Presence } from "@/lib/meetings/labels";
import * as operations from "@/lib/meetings/operations";
import type {
  ActionItemFormValues,
  AgendaItemFormValues,
  MeetingFormValues,
} from "@/lib/schemas/meetings";

const LIST = "/board/meetings";
const detail = (id: string) => `/board/meetings/${id}`;

export async function createMeeting(input: MeetingFormValues) {
  const actor = await requireCurrentActor();
  const created = await operations.createMeeting(actor, input);
  revalidatePath(LIST);
  redirect(detail(created.id));
}

export async function updateMeeting(
  meetingId: string,
  input: MeetingFormValues,
) {
  const actor = await requireCurrentActor();
  await operations.updateMeeting(actor, meetingId, input);
  revalidatePath(LIST);
  revalidatePath(detail(meetingId));
  redirect(detail(meetingId));
}

export async function deleteMeeting(meetingId: string) {
  const actor = await requireCurrentActor();
  await operations.deleteMeeting(actor, meetingId);
  revalidatePath(LIST);
  redirect(LIST);
}

async function mutate<T>(
  meetingId: string | null,
  run: (actor: Awaited<ReturnType<typeof requireCurrentActor>>) => Promise<T>,
) {
  const actor = await requireCurrentActor();
  const result = await run(actor);
  revalidatePath(LIST);
  revalidatePath(
    meetingId === null ? "/board/meetings/[id]" : detail(meetingId),
    meetingId === null ? "page" : undefined,
  );
  return result;
}

export async function addMeetingAttendees(
  meetingId: string,
  memberIds: string[],
) {
  await mutate(meetingId, async (actor) =>
    operations.addAttendees(actor, meetingId, memberIds),
  );
}

export async function removeMeetingAttendee(
  meetingId: string,
  memberId: string,
) {
  await mutate(meetingId, async (actor) =>
    operations.removeAttendee(actor, meetingId, memberId),
  );
}

export async function setMeetingPresence(
  meetingId: string,
  entries: { memberId: string; presence: Presence | null }[],
  options: { onlyUnmarked?: boolean } = {},
) {
  await mutate(meetingId, async (actor) =>
    operations.setPresence(actor, meetingId, entries, options),
  );
}

export async function addAgendaItem(
  meetingId: string,
  input: AgendaItemFormValues,
) {
  await mutate(meetingId, async (actor) =>
    operations.addAgendaItem(actor, meetingId, input),
  );
}

export async function updateAgendaItem(
  itemId: string,
  input: AgendaItemFormValues,
) {
  await mutate(null, async (actor) =>
    operations.updateAgendaItem(actor, itemId, input),
  );
}

export async function deleteAgendaItem(itemId: string) {
  await mutate(null, async (actor) =>
    operations.deleteAgendaItem(actor, itemId),
  );
}

export async function moveAgendaItem(itemId: string, direction: "up" | "down") {
  await mutate(null, async (actor) =>
    operations.moveAgendaItem(actor, itemId, direction),
  );
}

export async function addActionItem(
  meetingId: string,
  input: ActionItemFormValues,
) {
  await mutate(meetingId, async (actor) =>
    operations.addActionItem(actor, meetingId, input),
  );
}

export async function updateActionItem(
  itemId: string,
  input: ActionItemFormValues,
) {
  await mutate(null, async (actor) =>
    operations.updateActionItem(actor, itemId, input),
  );
}

export async function deleteActionItem(itemId: string) {
  await mutate(null, async (actor) =>
    operations.deleteActionItem(actor, itemId),
  );
}

/** Also allowed for the item's owner without meetings access. */
export async function setActionItemStatus(
  itemId: string,
  status: ActionStatus,
) {
  const actor = await requireCurrentActor();
  await operations.setActionItemStatus(actor, itemId, status);
  revalidatePath("/");
  revalidatePath(LIST);
  revalidatePath("/board/meetings/[id]", "page");
}
