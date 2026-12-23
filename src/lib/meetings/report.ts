import type { MeetingType, Presence } from "./labels";
import { MEETING_TYPES } from "./labels";

export interface AttendanceRow {
  memberId: string;
  memberName: string;
  meetingType: MeetingType;
  presence: Presence | null;
}

export interface AttendanceCounts {
  /** Meetings the person was on the list for. */
  invited: number;
  present: number;
  absent: number;
  excused: number;
}

export interface MemberAttendance {
  memberId: string;
  memberName: string;
  byType: Record<MeetingType, AttendanceCounts>;
  total: AttendanceCounts;
}

const empty = (): AttendanceCounts => ({
  invited: 0,
  present: 0,
  absent: 0,
  excused: 0,
});

/** Share of marked meetings the person was present at, or null when none is marked yet. */
export function attendanceRate(counts: AttendanceCounts): number | null {
  const marked = counts.present + counts.absent + counts.excused;
  return marked === 0 ? null : counts.present / marked;
}

/** Rows of meetings that count (not cancelled); one per person and meeting. */
export function summarizeAttendance(
  rows: readonly AttendanceRow[],
): MemberAttendance[] {
  const people = new Map<string, MemberAttendance>();
  for (const row of rows) {
    let person = people.get(row.memberId);
    if (person === undefined) {
      person = {
        memberId: row.memberId,
        memberName: row.memberName,
        byType: Object.fromEntries(
          MEETING_TYPES.map((type) => [type, empty()]),
        ) as Record<MeetingType, AttendanceCounts>,
        total: empty(),
      };
      people.set(row.memberId, person);
    }
    for (const counts of [person.byType[row.meetingType], person.total]) {
      counts.invited += 1;
      if (row.presence !== null) {
        counts[row.presence] += 1;
      }
    }
  }
  return [...people.values()].toSorted((a, b) =>
    a.memberName.localeCompare(b.memberName, "pl"),
  );
}

/** Both ends are days (local midnight); the end day is included. */
export function periodBounds(
  startDay: Date | null,
  endDay: Date | null,
): { from: Date | null; to: Date | null } {
  let to: Date | null = null;
  if (endDay !== null) {
    to = new Date(endDay);
    to.setDate(to.getDate() + 1);
  }
  return { from: startDay, to };
}
