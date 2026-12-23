import { describe, expect, it } from "vitest";

import {
  formatMeetingDateTime,
  isActionItemOverdue,
  isClubDateTime,
  parseClubDateTime,
  toClubDateTimeInput,
} from "@/lib/meetings/datetime";
import {
  attendanceRate,
  periodBounds,
  summarizeAttendance,
} from "@/lib/meetings/report";
import { sortMeetings } from "@/lib/meetings/sort";

describe("meeting date and time", () => {
  it("reads winter and summer wall time as Warsaw time", () => {
    expect(parseClubDateTime("2026-01-15T18:00").toISOString()).toBe(
      "2026-01-15T17:00:00.000Z",
    );
    expect(parseClubDateTime("2026-07-15T18:00").toISOString()).toBe(
      "2026-07-15T16:00:00.000Z",
    );
  });

  it("keeps the wall time on both sides of the spring change (2026-03-29)", () => {
    expect(parseClubDateTime("2026-03-29T01:30").toISOString()).toBe(
      "2026-03-29T00:30:00.000Z",
    );
    expect(parseClubDateTime("2026-03-29T03:30").toISOString()).toBe(
      "2026-03-29T01:30:00.000Z",
    );
    expect(toClubDateTimeInput(parseClubDateTime("2026-03-29T18:00"))).toBe(
      "2026-03-29T18:00",
    );
  });

  it("moves a skipped time forward instead of failing", () => {
    expect(toClubDateTimeInput(parseClubDateTime("2026-03-29T02:30"))).toBe(
      "2026-03-29T03:30",
    );
  });

  it("round-trips around the autumn change (2026-10-25)", () => {
    for (const value of [
      "2026-10-25T01:59",
      "2026-10-25T03:00",
      "2026-10-25T18:00",
    ]) {
      expect(toClubDateTimeInput(parseClubDateTime(value))).toBe(value);
    }
    expect(parseClubDateTime("2026-10-25T18:00").toISOString()).toBe(
      "2026-10-25T17:00:00.000Z",
    );
  });

  it("rejects impossible values", () => {
    expect(isClubDateTime("2026-02-30T10:00")).toBe(false);
    expect(isClubDateTime("2026-02-10T24:00")).toBe(false);
    expect(isClubDateTime("2026-02-10")).toBe(false);
    expect(() => parseClubDateTime("nope")).toThrow(RangeError);
  });

  it("formats in Warsaw time", () => {
    expect(formatMeetingDateTime(new Date("2026-07-15T16:00:00Z"))).toContain(
      "18:00",
    );
  });
});

const due = (value: string) => new Date(`${value}T00:00:00+02:00`);

describe("overdue action items", () => {
  const now = new Date("2026-05-10T10:00:00Z");
  it("is overdue only after the due day, and only while open", () => {
    expect(
      isActionItemOverdue({ dueAt: due("2026-05-09"), status: "open" }, now),
    ).toBe(true);
    expect(
      isActionItemOverdue({ dueAt: due("2026-05-10"), status: "open" }, now),
    ).toBe(false);
    expect(
      isActionItemOverdue({ dueAt: due("2026-05-09"), status: "done" }, now),
    ).toBe(false);
    expect(isActionItemOverdue({ dueAt: null, status: "open" }, now)).toBe(
      false,
    );
  });
});

describe("sortMeetings", () => {
  const now = new Date("2026-05-10T10:00:00Z");
  const meeting = (id: string, at: string, status = "planned") => ({
    id,
    status,
    scheduledAt: new Date(at),
  });
  it("lists upcoming first (soonest on top), then the rest newest first", () => {
    const sorted = sortMeetings(
      [
        meeting("old", "2026-01-01T10:00:00Z", "completed"),
        meeting("later", "2026-07-01T10:00:00Z"),
        meeting("recent", "2026-05-01T10:00:00Z", "completed"),
        meeting("soon", "2026-05-20T10:00:00Z"),
        meeting("missed", "2026-04-01T10:00:00Z"),
        meeting("called-off", "2026-06-01T10:00:00Z", "cancelled"),
      ],
      now,
    );
    expect(sorted.map(({ id }) => id)).toEqual([
      "soon",
      "later",
      "called-off",
      "recent",
      "missed",
      "old",
    ]);
  });
});

describe("attendance summary", () => {
  it("counts per person and meeting type", () => {
    const rows = [
      {
        memberId: "a",
        memberName: "Ala",
        meetingType: "board" as const,
        presence: "present" as const,
      },
      {
        memberId: "a",
        memberName: "Ala",
        meetingType: "board" as const,
        presence: "absent" as const,
      },
      {
        memberId: "a",
        memberName: "Ala",
        meetingType: "strategic" as const,
        presence: null,
      },
      {
        memberId: "b",
        memberName: "Ąček",
        meetingType: "board" as const,
        presence: "excused" as const,
      },
    ];
    const [ala, acek] = summarizeAttendance(rows);
    expect(ala.memberName).toBe("Ala");
    expect(ala.byType.board).toEqual({
      invited: 2,
      present: 1,
      absent: 1,
      excused: 0,
    });
    expect(ala.byType.strategic).toEqual({
      invited: 1,
      present: 0,
      absent: 0,
      excused: 0,
    });
    expect(ala.total.invited).toBe(3);
    expect(attendanceRate(ala.total)).toBe(0.5);
    expect(attendanceRate(ala.byType.strategic)).toBeNull();
    expect(acek.total.excused).toBe(1);
  });

  it("includes the whole end day of a period", () => {
    const { from, to } = periodBounds(
      new Date(2026, 0, 1),
      new Date(2026, 0, 31),
    );
    expect(from).toEqual(new Date(2026, 0, 1));
    expect(to).toEqual(new Date(2026, 1, 1));
    expect(periodBounds(null, null)).toEqual({ from: null, to: null });
  });
});
