import {
  and,
  asc,
  eq,
  exists,
  inArray,
  isNull,
  max,
  ne,
  sql,
} from "drizzle-orm";

import type { Transaction } from "@/db";
import { db } from "@/db";
import {
  boardMeeting,
  boardMeetingActionItem,
  boardMeetingAgendaItem,
  boardMeetingAttendee,
} from "@/db/schema/meetings";
import { member } from "@/db/schema/members";
import type { Actor } from "@/lib/actor";
import { assertActorCan } from "@/lib/actor";
import { parseFormDate } from "@/lib/form-dates";
import { OperationError } from "@/lib/operation-error";
import { STALE_FORM_MESSAGE } from "@/lib/roles/messages";
import type {
  ActionItemFormValues,
  AgendaItemFormValues,
  MeetingFormValues,
} from "@/lib/schemas/meetings";
import {
  actionItemFormSchema,
  agendaItemFormSchema,
  meetingDateTime,
  meetingFormSchema,
  presenceEntrySchema,
} from "@/lib/schemas/meetings";
import { emptyToNull } from "@/lib/utils";

import { parseClubDateTime } from "./datetime";
import type { ActionStatus, Presence } from "./labels";

function ownerIds(value: string | undefined): string[] {
  const owner = emptyToNull(value);
  return owner === null ? [] : [owner];
}

export function assertCanReadMeetings(actor: Actor) {
  assertActorCan(
    actor,
    "meetings",
    "read",
    "Tylko zarząd ma dostęp do spotkań zarządu.",
  );
}

export function assertCanWriteMeetings(actor: Actor) {
  assertActorCan(
    actor,
    "meetings",
    "write",
    "Tylko zarząd może zarządzać spotkaniami zarządu.",
  );
}

const MEETING_NOT_FOUND = "Nie znaleziono spotkania.";
const ITEM_NOT_FOUND = "Nie znaleziono tego punktu.";

/** Serialises changes of one meeting's agenda. */
async function lockMeeting(tx: Transaction, meetingId: string) {
  await tx.execute(
    sql`select 1 from board_meeting where id = ${meetingId} for update`,
  );
}

function assertFresh(loaded: string | undefined, current: Date) {
  if (loaded !== undefined && loaded !== current.toISOString()) {
    throw new OperationError("conflict", STALE_FORM_MESSAGE);
  }
}

async function requireMeeting(executor: typeof db | Transaction, id: string) {
  const row = await executor.query.boardMeeting.findFirst({
    where: eq(boardMeeting.id, id),
  });
  if (row === undefined) {
    throw new OperationError("not_found", MEETING_NOT_FOUND);
  }
  return row;
}

async function assertMembersExist(
  executor: typeof db | Transaction,
  ids: readonly string[],
) {
  const unique = [...new Set(ids)];
  if (unique.length === 0) {
    return;
  }
  const found = await executor
    .select({ id: member.id })
    .from(member)
    .where(inArray(member.id, unique));
  if (found.length !== unique.length) {
    throw new OperationError("not_found", "Nie znaleziono wybranej osoby.");
  }
}

function dateTimeOf(values: { date: string; time: string }): Date {
  try {
    return parseClubDateTime(meetingDateTime(values));
  } catch {
    throw new OperationError(
      "invalid",
      "Podaj poprawną datę i godzinę.",
      "date",
    );
  }
}

export async function createMeeting(
  actor: Actor,
  input: MeetingFormValues,
): Promise<typeof boardMeeting.$inferSelect> {
  assertCanWriteMeetings(actor);
  const values = meetingFormSchema.parse(input);
  const scheduledAt = dateTimeOf(values);
  const attendeeIds = [...new Set(values.attendeeIds)];
  return db.transaction(async (tx) => {
    await assertMembersExist(tx, attendeeIds);
    const [created] = await tx
      .insert(boardMeeting)
      .values({
        title: values.title,
        type: values.type,
        status: values.status,
        scheduledAt,
        summary: emptyToNull(values.summary),
        createdByMemberId: actor.permissions.memberId,
      })
      .returning();
    if (attendeeIds.length > 0) {
      await tx
        .insert(boardMeetingAttendee)
        .values(
          attendeeIds.map((memberId) => ({ meetingId: created.id, memberId })),
        );
    }
    return created;
  });
}

export async function updateMeeting(
  actor: Actor,
  meetingId: string,
  input: MeetingFormValues,
): Promise<void> {
  assertCanWriteMeetings(actor);
  const values = meetingFormSchema.parse(input);
  const scheduledAt = dateTimeOf(values);
  await db.transaction(async (tx) => {
    const current = await requireMeeting(tx, meetingId);
    assertFresh(values.loadedUpdatedAt, current.updatedAt);
    await tx
      .update(boardMeeting)
      .set({
        title: values.title,
        type: values.type,
        status: values.status,
        scheduledAt,
        summary: emptyToNull(values.summary),
        updatedAt: new Date(),
      })
      .where(eq(boardMeeting.id, meetingId));
  });
}

export async function deleteMeeting(
  actor: Actor,
  meetingId: string,
): Promise<void> {
  assertCanWriteMeetings(actor);
  const deleted = await db
    .delete(boardMeeting)
    .where(eq(boardMeeting.id, meetingId))
    .returning({ id: boardMeeting.id });
  if (deleted.length === 0) {
    throw new OperationError("not_found", MEETING_NOT_FOUND);
  }
}

export async function addAttendees(
  actor: Actor,
  meetingId: string,
  memberIds: string[],
): Promise<void> {
  assertCanWriteMeetings(actor);
  await db.transaction(async (tx) => {
    await requireMeeting(tx, meetingId);
    await assertMembersExist(tx, memberIds);
    if (memberIds.length > 0) {
      await tx
        .insert(boardMeetingAttendee)
        .values(
          [...new Set(memberIds)].map((memberId) => ({ meetingId, memberId })),
        )
        .onConflictDoNothing();
    }
  });
}

export async function removeAttendee(
  actor: Actor,
  meetingId: string,
  memberId: string,
): Promise<void> {
  assertCanWriteMeetings(actor);
  await db
    .delete(boardMeetingAttendee)
    .where(
      and(
        eq(boardMeetingAttendee.meetingId, meetingId),
        eq(boardMeetingAttendee.memberId, memberId),
      ),
    );
}

/**
 * Marks several people at once; null clears a mark. With `onlyUnmarked` a
 * mark somebody else made meanwhile is never overwritten: the condition is
 * part of the UPDATE, and skipped rows are not an error.
 */
export async function setPresence(
  actor: Actor,
  meetingId: string,
  entries: { memberId: string; presence: Presence | null }[],
  options: { onlyUnmarked?: boolean } = {},
): Promise<void> {
  assertCanWriteMeetings(actor);
  const parsed = entries.map((entry) => presenceEntrySchema.parse(entry));
  const onlyUnmarked = options.onlyUnmarked === true;
  await db.transaction(async (tx) => {
    await requireMeeting(tx, meetingId);
    for (const { memberId, presence } of parsed) {
      const updated = await tx
        .update(boardMeetingAttendee)
        .set({ presence })
        .where(
          and(
            eq(boardMeetingAttendee.meetingId, meetingId),
            eq(boardMeetingAttendee.memberId, memberId),
            onlyUnmarked ? isNull(boardMeetingAttendee.presence) : undefined,
          ),
        )
        .returning({ memberId: boardMeetingAttendee.memberId });
      if (updated.length === 0 && !onlyUnmarked) {
        throw new OperationError(
          "not_found",
          "Ta osoba nie jest na liście uczestników.",
        );
      }
    }
  });
}

export async function addAgendaItem(
  actor: Actor,
  meetingId: string,
  input: AgendaItemFormValues,
): Promise<void> {
  assertCanWriteMeetings(actor);
  const values = agendaItemFormSchema.parse(input);
  await db.transaction(async (tx) => {
    await requireMeeting(tx, meetingId);
    await lockMeeting(tx, meetingId);
    await assertMembersExist(tx, ownerIds(values.ownerMemberId));
    const [{ last }] = await tx
      .select({ last: max(boardMeetingAgendaItem.position) })
      .from(boardMeetingAgendaItem)
      .where(eq(boardMeetingAgendaItem.meetingId, meetingId));
    await tx.insert(boardMeetingAgendaItem).values({
      meetingId,
      title: values.title,
      description: emptyToNull(values.description),
      ownerMemberId: emptyToNull(values.ownerMemberId),
      decisionNotes: emptyToNull(values.decisionNotes),
      needsFollowUp: values.needsFollowUp,
      position: (last ?? -1) + 1,
    });
  });
}

export async function updateAgendaItem(
  actor: Actor,
  itemId: string,
  input: AgendaItemFormValues,
): Promise<void> {
  assertCanWriteMeetings(actor);
  const values = agendaItemFormSchema.parse(input);
  await db.transaction(async (tx) => {
    const current = await tx.query.boardMeetingAgendaItem.findFirst({
      where: eq(boardMeetingAgendaItem.id, itemId),
    });
    if (current === undefined) {
      throw new OperationError("not_found", ITEM_NOT_FOUND);
    }
    assertFresh(values.loadedUpdatedAt, current.updatedAt);
    await assertMembersExist(tx, ownerIds(values.ownerMemberId));
    await tx
      .update(boardMeetingAgendaItem)
      .set({
        title: values.title,
        description: emptyToNull(values.description),
        ownerMemberId: emptyToNull(values.ownerMemberId),
        decisionNotes: emptyToNull(values.decisionNotes),
        needsFollowUp: values.needsFollowUp,
        updatedAt: new Date(),
      })
      .where(eq(boardMeetingAgendaItem.id, itemId));
  });
}

async function renumberAgenda(tx: Transaction, meetingId: string) {
  const items = await tx
    .select({ id: boardMeetingAgendaItem.id })
    .from(boardMeetingAgendaItem)
    .where(eq(boardMeetingAgendaItem.meetingId, meetingId))
    .orderBy(
      asc(boardMeetingAgendaItem.position),
      asc(boardMeetingAgendaItem.id),
    );
  for (const [index, { id }] of items.entries()) {
    await tx
      .update(boardMeetingAgendaItem)
      .set({ position: index })
      .where(eq(boardMeetingAgendaItem.id, id));
  }
}

export async function deleteAgendaItem(
  actor: Actor,
  itemId: string,
): Promise<void> {
  assertCanWriteMeetings(actor);
  await db.transaction(async (tx) => {
    const item = await tx.query.boardMeetingAgendaItem.findFirst({
      columns: { meetingId: true },
      where: eq(boardMeetingAgendaItem.id, itemId),
    });
    if (item === undefined) {
      throw new OperationError("not_found", ITEM_NOT_FOUND);
    }
    await lockMeeting(tx, item.meetingId);
    await tx
      .delete(boardMeetingAgendaItem)
      .where(eq(boardMeetingAgendaItem.id, itemId));
    await renumberAgenda(tx, item.meetingId);
  });
}

/** Swaps the point with its neighbour; at the edge nothing happens. */
export async function moveAgendaItem(
  actor: Actor,
  itemId: string,
  direction: "up" | "down",
): Promise<void> {
  assertCanWriteMeetings(actor);
  await db.transaction(async (tx) => {
    const item = await tx.query.boardMeetingAgendaItem.findFirst({
      where: eq(boardMeetingAgendaItem.id, itemId),
    });
    if (item === undefined) {
      throw new OperationError("not_found", ITEM_NOT_FOUND);
    }
    await lockMeeting(tx, item.meetingId);
    await renumberAgenda(tx, item.meetingId);
    const ordered = await tx
      .select({ id: boardMeetingAgendaItem.id })
      .from(boardMeetingAgendaItem)
      .where(eq(boardMeetingAgendaItem.meetingId, item.meetingId))
      .orderBy(asc(boardMeetingAgendaItem.position));
    const index = ordered.findIndex(({ id }) => id === itemId);
    const neighbourIndex = direction === "up" ? index - 1 : index + 1;
    if (neighbourIndex < 0 || neighbourIndex >= ordered.length) {
      return;
    }
    const neighbour = ordered[neighbourIndex];
    await tx
      .update(boardMeetingAgendaItem)
      .set({ position: neighbourIndex })
      .where(eq(boardMeetingAgendaItem.id, itemId));
    await tx
      .update(boardMeetingAgendaItem)
      .set({ position: index })
      .where(eq(boardMeetingAgendaItem.id, neighbour.id));
  });
}

async function assertAgendaItemInMeeting(
  tx: Transaction,
  meetingId: string,
  agendaItemId: string,
) {
  const found = await tx.query.boardMeetingAgendaItem.findFirst({
    where: and(
      eq(boardMeetingAgendaItem.id, agendaItemId),
      eq(boardMeetingAgendaItem.meetingId, meetingId),
    ),
  });
  if (found === undefined) {
    throw new OperationError(
      "invalid",
      "Ten punkt agendy nie należy do tego spotkania.",
      "agendaItemId",
    );
  }
}

export async function addActionItem(
  actor: Actor,
  meetingId: string,
  input: ActionItemFormValues,
): Promise<void> {
  assertCanWriteMeetings(actor);
  const values = actionItemFormSchema.parse(input);
  await db.transaction(async (tx) => {
    await requireMeeting(tx, meetingId);
    await assertMembersExist(tx, [values.ownerMemberId]);
    if (values.agendaItemId !== undefined && values.agendaItemId !== "") {
      await assertAgendaItemInMeeting(tx, meetingId, values.agendaItemId);
    }
    await tx.insert(boardMeetingActionItem).values({
      meetingId,
      agendaItemId: emptyToNull(values.agendaItemId),
      title: values.title,
      description: emptyToNull(values.description),
      ownerMemberId: values.ownerMemberId,
      dueAt: parseFormDate(values.dueAt),
      status: values.status,
    });
  });
}

export async function updateActionItem(
  actor: Actor,
  itemId: string,
  input: ActionItemFormValues,
): Promise<void> {
  assertCanWriteMeetings(actor);
  const values = actionItemFormSchema.parse(input);
  await db.transaction(async (tx) => {
    const current = await tx.query.boardMeetingActionItem.findFirst({
      where: eq(boardMeetingActionItem.id, itemId),
    });
    if (current === undefined) {
      throw new OperationError("not_found", ITEM_NOT_FOUND);
    }
    assertFresh(values.loadedUpdatedAt, current.updatedAt);
    await assertMembersExist(tx, [values.ownerMemberId]);
    if (values.agendaItemId !== undefined && values.agendaItemId !== "") {
      await assertAgendaItemInMeeting(
        tx,
        current.meetingId,
        values.agendaItemId,
      );
    }
    await tx
      .update(boardMeetingActionItem)
      .set({
        agendaItemId: emptyToNull(values.agendaItemId),
        title: values.title,
        description: emptyToNull(values.description),
        ownerMemberId: values.ownerMemberId,
        dueAt: parseFormDate(values.dueAt),
        status: values.status,
        updatedAt: new Date(),
      })
      .where(eq(boardMeetingActionItem.id, itemId));
  });
}

export async function deleteActionItem(
  actor: Actor,
  itemId: string,
): Promise<void> {
  assertCanWriteMeetings(actor);
  const deleted = await db
    .delete(boardMeetingActionItem)
    .where(eq(boardMeetingActionItem.id, itemId))
    .returning({ id: boardMeetingActionItem.id });
  if (deleted.length === 0) {
    throw new OperationError("not_found", ITEM_NOT_FOUND);
  }
}

/**
 * Board (meetings:write) may set any status. The owner of an item may only
 * switch their own item between open and done, without any other access, and
 * not while its meeting is cancelled. The conditions are part of the UPDATE,
 * so a change made meanwhile can't be overwritten.
 */
export async function setActionItemStatus(
  actor: Actor,
  itemId: string,
  status: ActionStatus,
): Promise<void> {
  const canWrite = actor.permissions.grants.has("meetings:write");
  if (!canWrite && status === "cancelled") {
    throw new OperationError(
      "forbidden",
      "Anulować zadanie może tylko zarząd.",
    );
  }
  const updated = await db
    .update(boardMeetingActionItem)
    .set({ status, updatedAt: new Date() })
    .where(
      and(
        eq(boardMeetingActionItem.id, itemId),
        canWrite
          ? undefined
          : and(
              eq(
                boardMeetingActionItem.ownerMemberId,
                actor.permissions.memberId,
              ),
              ne(boardMeetingActionItem.status, "cancelled"),
              exists(
                db
                  .select({ one: sql`1` })
                  .from(boardMeeting)
                  .where(
                    and(
                      eq(boardMeeting.id, boardMeetingActionItem.meetingId),
                      ne(boardMeeting.status, "cancelled"),
                    ),
                  ),
              ),
            ),
      ),
    )
    .returning({ id: boardMeetingActionItem.id });
  if (updated.length === 0) {
    // Don't reveal which items exist.
    throw new OperationError("not_found", ITEM_NOT_FOUND);
  }
}
