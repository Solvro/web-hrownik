import {
  and,
  asc,
  desc,
  eq,
  gte,
  isNotNull,
  isNull,
  lt,
  lte,
  ne,
  or,
  sql,
} from "drizzle-orm";
import type { SQL } from "drizzle-orm";

import { db } from "@/db";
import { boardSettings } from "@/db/schema/boards";
import {
  boardMeeting,
  boardMeetingActionItem,
  boardMeetingAgendaItem,
  boardMeetingAttendee,
} from "@/db/schema/meetings";
import { member } from "@/db/schema/members";
import { roleAssignment, roleDefinition } from "@/db/schema/roles";
import type { Actor } from "@/lib/actor";
import { OperationError } from "@/lib/operation-error";

import { assertCanReadMeetings } from "./operations";
import type { AttendanceRow } from "./report";
import { summarizeAttendance } from "./report";

/** Everything about one meeting, for people with meetings:read. */
export async function getMeetingDetail(actor: Actor, meetingId: string) {
  assertCanReadMeetings(actor);
  const meeting = await db.query.boardMeeting.findFirst({
    where: eq(boardMeeting.id, meetingId),
    with: {
      attendees: {
        with: { member: { columns: { id: true, fullName: true } } },
      },
      agendaItems: {
        orderBy: [
          asc(boardMeetingAgendaItem.position),
          asc(boardMeetingAgendaItem.id),
        ],
        with: { owner: { columns: { id: true, fullName: true } } },
      },
      actionItems: {
        orderBy: [
          asc(boardMeetingActionItem.dueAt),
          asc(boardMeetingActionItem.title),
        ],
        with: { owner: { columns: { id: true, fullName: true } } },
      },
    },
  });
  if (meeting === undefined) {
    throw new OperationError("not_found", "Nie znaleziono spotkania.");
  }
  return {
    ...meeting,
    attendees: meeting.attendees.toSorted((a, b) =>
      a.member.fullName.localeCompare(b.member.fullName, "pl"),
    ),
  };
}

export async function listMeetings(actor: Actor) {
  assertCanReadMeetings(actor);
  const rows = await db.query.boardMeeting.findMany({
    columns: {
      id: true,
      title: true,
      type: true,
      status: true,
      scheduledAt: true,
    },
    with: {
      attendees: { columns: { presence: true } },
      actionItems: { columns: { status: true } },
    },
  });
  return rows.map(({ attendees, actionItems, ...meeting }) => ({
    ...meeting,
    attendeeCount: attendees.length,
    presentCount: attendees.filter(({ presence }) => presence === "present")
      .length,
    openActionItemCount: actionItems.filter(({ status }) => status === "open")
      .length,
  }));
}

export async function countUpcomingMeetings(actor: Actor): Promise<number> {
  assertCanReadMeetings(actor);
  return db.$count(
    boardMeeting,
    and(
      eq(boardMeeting.status, "planned"),
      gte(boardMeeting.scheduledAt, new Date()),
    ),
  );
}

/** Everyone to pick as a participant or owner. */
export async function listPeopleForMeetings(actor: Actor) {
  assertCanReadMeetings(actor);
  return db
    .select({ id: member.id, fullName: member.fullName })
    .from(member)
    .where(ne(member.status, "inactive"))
    .orderBy(asc(member.fullName));
}

/** Members of the active board term, offered as attendees of a new meeting. */
export async function listActiveBoardMemberIds(
  actor: Actor,
): Promise<string[]> {
  assertCanReadMeetings(actor);
  const rows = await db
    .selectDistinct({ memberId: roleAssignment.memberId })
    .from(roleAssignment)
    .innerJoin(
      roleDefinition,
      eq(roleAssignment.roleDefinitionId, roleDefinition.id),
    )
    .where(
      and(
        eq(roleDefinition.scope, "board"),
        isNull(roleAssignment.endedAt),
        sql`${roleAssignment.boardTermId} = (SELECT ${boardSettings.activeBoardTermId} FROM ${boardSettings} WHERE ${boardSettings.id} = 'singleton')`,
      ),
    );
  return rows.map(({ memberId }) => memberId);
}

export interface ReportPeriod {
  from: Date | null;
  /** Exclusive. */
  to: Date | null;
}

/** With `startedBy`, only meetings that already began or were completed. */
function inPeriod(period: ReportPeriod, startedBy?: Date): SQL[] {
  return [
    ...(startedBy === undefined
      ? []
      : [
          or(
            lte(boardMeeting.scheduledAt, startedBy),
            eq(boardMeeting.status, "completed"),
          ),
        ].filter((condition) => condition !== undefined)),
    ne(boardMeeting.status, "cancelled"),
    ...(period.from === null
      ? []
      : [gte(boardMeeting.scheduledAt, period.from)]),
    ...(period.to === null ? [] : [lt(boardMeeting.scheduledAt, period.to)]),
  ];
}

/** Cancelled meetings are left out of all of it. */
export async function getMeetingsReport(
  actor: Actor,
  period: ReportPeriod,
  now = new Date(),
) {
  assertCanReadMeetings(actor);
  const [meetingCount, attendanceRows, actionItems, followUps] =
    await Promise.all([
      db.$count(boardMeeting, and(...inPeriod(period, now))),
      db
        .select({
          memberId: member.id,
          memberName: member.fullName,
          meetingType: boardMeeting.type,
          presence: boardMeetingAttendee.presence,
        })
        .from(boardMeetingAttendee)
        .innerJoin(
          boardMeeting,
          eq(boardMeetingAttendee.meetingId, boardMeeting.id),
        )
        .innerJoin(member, eq(boardMeetingAttendee.memberId, member.id))
        .where(and(...inPeriod(period, now))),
      db
        .select({
          id: boardMeetingActionItem.id,
          title: boardMeetingActionItem.title,
          dueAt: boardMeetingActionItem.dueAt,
          status: boardMeetingActionItem.status,
          ownerId: boardMeetingActionItem.ownerMemberId,
          ownerName: member.fullName,
          meetingId: boardMeeting.id,
          meetingTitle: boardMeeting.title,
        })
        .from(boardMeetingActionItem)
        .innerJoin(
          boardMeeting,
          eq(boardMeetingActionItem.meetingId, boardMeeting.id),
        )
        .leftJoin(member, eq(boardMeetingActionItem.ownerMemberId, member.id))
        .where(
          and(eq(boardMeetingActionItem.status, "open"), ...inPeriod(period)),
        )
        .orderBy(
          asc(boardMeetingActionItem.dueAt),
          asc(boardMeetingActionItem.title),
        ),
      db
        .select({
          id: boardMeetingAgendaItem.id,
          title: boardMeetingAgendaItem.title,
          decisionNotes: boardMeetingAgendaItem.decisionNotes,
          meetingId: boardMeeting.id,
          meetingTitle: boardMeeting.title,
          scheduledAt: boardMeeting.scheduledAt,
        })
        .from(boardMeetingAgendaItem)
        .innerJoin(
          boardMeeting,
          eq(boardMeetingAgendaItem.meetingId, boardMeeting.id),
        )
        .where(
          and(
            eq(boardMeetingAgendaItem.needsFollowUp, true),
            ...inPeriod(period),
          ),
        )
        .orderBy(
          desc(boardMeeting.scheduledAt),
          asc(boardMeetingAgendaItem.position),
        ),
    ]);
  const rows: AttendanceRow[] = attendanceRows.map((row) => ({
    ...row,
    meetingType: row.meetingType,
  }));
  return {
    meetingCount,
    attendance: summarizeAttendance(rows),
    actionItems,
    followUps,
  };
}

/**
 * A person's own open action items. No meeting data goes with them: only
 * what the owner needs to do and tick off.
 */
export async function listMyOpenActionItems(memberId: string) {
  return db
    .select({
      id: boardMeetingActionItem.id,
      title: boardMeetingActionItem.title,
      description: boardMeetingActionItem.description,
      dueAt: boardMeetingActionItem.dueAt,
      status: boardMeetingActionItem.status,
    })
    .from(boardMeetingActionItem)
    .innerJoin(
      boardMeeting,
      eq(boardMeetingActionItem.meetingId, boardMeeting.id),
    )
    .where(
      and(
        eq(boardMeetingActionItem.ownerMemberId, memberId),
        eq(boardMeetingActionItem.status, "open"),
        ne(boardMeeting.status, "cancelled"),
      ),
    )
    .orderBy(
      asc(boardMeetingActionItem.dueAt),
      asc(boardMeetingActionItem.title),
    );
}

/** Marked attendance of one person: board readers and the person themselves. */
export async function getMemberAttendanceHistory(
  actor: Actor,
  memberId: string,
) {
  const allowed =
    actor.permissions.grants.has("meetings:read") ||
    actor.permissions.memberId === memberId;
  if (!allowed) {
    return [];
  }
  return db
    .select({
      meetingId: boardMeeting.id,
      title: boardMeeting.title,
      type: boardMeeting.type,
      scheduledAt: boardMeeting.scheduledAt,
      presence: boardMeetingAttendee.presence,
    })
    .from(boardMeetingAttendee)
    .innerJoin(
      boardMeeting,
      eq(boardMeetingAttendee.meetingId, boardMeeting.id),
    )
    .where(
      and(
        eq(boardMeetingAttendee.memberId, memberId),
        isNotNull(boardMeetingAttendee.presence),
        ne(boardMeeting.status, "cancelled"),
      ),
    )
    .orderBy(desc(boardMeeting.scheduledAt));
}
