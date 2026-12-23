import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";

import { db } from "@/db";
import {
  boardMeeting,
  boardMeetingActionItem,
  boardMeetingAgendaItem,
  boardMeetingAttendee,
} from "@/db/schema/meetings";
import { member } from "@/db/schema/members";
import type { Actor } from "@/lib/actor";
import { loadActor } from "@/lib/actor";
import { toClubDateTimeInput } from "@/lib/meetings/datetime";
import * as ops from "@/lib/meetings/operations";
import {
  getMeetingDetail,
  getMeetingsReport,
  getMemberAttendanceHistory,
  listMeetings,
  listMyOpenActionItems,
} from "@/lib/meetings/queries";
import type { MeetingFormValues } from "@/lib/schemas/meetings";

import { createMemberWithoutGrants, getAdminMemberId } from "./helpers";

function actorWith(memberId: string, ...grants: string[]): Actor {
  return {
    permissions: { memberId, grants: new Set(grants), leadProjectIds: [] },
    source: "ui",
  };
}

const meetingValues = (
  overrides: Partial<MeetingFormValues> = {},
): MeetingFormValues => ({
  title: "Zarząd",
  type: "board",
  status: "planned",
  date: "2026-05-12",
  time: "18:00",
  summary: "",
  ...overrides,
});

const item = (overrides = {}) => ({
  title: "Punkt",
  description: "",
  ownerMemberId: "",
  decisionNotes: "",
  needsFollowUp: false,
  ...overrides,
});

const action = (ownerMemberId: string, overrides = {}) => ({
  title: "Zadanie",
  description: "tajny opis",
  ownerMemberId,
  dueAt: "2026-05-01",
  status: "open" as const,
  agendaItemId: "",
  ...overrides,
});

const REPORT_NOW = new Date("2027-01-01T00:00:00Z");

let admin: Actor;
let adminId: string;

async function actionItemStatus() {
  const row = await db.query.boardMeetingActionItem.findFirst();
  return row?.status;
}

async function meetingTitle() {
  const row = await db.query.boardMeeting.findFirst();
  return row?.title;
}

async function agendaItemsOf(meetingId: string) {
  const detail = await getMeetingDetail(admin, meetingId);
  return detail.agendaItems;
}

async function agendaTitlesOf(meetingId: string) {
  const items = await agendaItemsOf(meetingId);
  return items.map(({ title }) => title);
}

async function setup() {
  const ownerId = await createMemberWithoutGrants();
  const strangerId = await createMemberWithoutGrants();
  const meeting = await ops.createMeeting(
    admin,
    meetingValues({
      title: "Poufne spotkanie",
      summary: "tajne notatki",
      attendeeIds: [adminId],
    }),
  );
  await ops.addAgendaItem(
    admin,
    meeting.id,
    item({ title: "Tajny punkt", decisionNotes: "tajna decyzja" }),
  );
  await ops.addActionItem(admin, meeting.id, action(ownerId));
  const [created] = await db.select().from(boardMeetingActionItem);
  return {
    ownerId,
    strangerId,
    meeting,
    created,
    owner: actorWith(ownerId),
    stranger: actorWith(strangerId),
  };
}

describe("board meetings", () => {
  beforeEach(async () => {
    await db.delete(boardMeeting);
    adminId = await getAdminMemberId();
    admin = await loadActor(adminId, "ui");
  });

  describe("seeded permissions", () => {
    it("gives the board group meetings access", () => {
      expect(admin.permissions.grants.has("meetings:read")).toBe(true);
      expect(admin.permissions.grants.has("meetings:write")).toBe(true);
    });
  });

  describe("permission matrix", () => {
    it("refuses everything without meetings:read", async () => {
      const nobody = actorWith(await createMemberWithoutGrants());
      const meeting = await ops.createMeeting(admin, meetingValues());
      await expect(getMeetingDetail(nobody, meeting.id)).rejects.toMatchObject({
        code: "forbidden",
      });
      await expect(listMeetings(nobody)).rejects.toMatchObject({
        code: "forbidden",
      });
      await expect(
        getMeetingsReport(nobody, { from: null, to: null }),
      ).rejects.toMatchObject({ code: "forbidden" });
    });

    it("lets read-only people look but not change", async () => {
      const reader = actorWith(
        await createMemberWithoutGrants(),
        "meetings:read",
      );
      const meeting = await ops.createMeeting(admin, meetingValues());
      await expect(getMeetingDetail(reader, meeting.id)).resolves.toMatchObject(
        {
          id: meeting.id,
        },
      );
      await expect(
        ops.createMeeting(reader, meetingValues()),
      ).rejects.toMatchObject({ code: "forbidden" });
      await expect(
        ops.updateMeeting(reader, meeting.id, meetingValues()),
      ).rejects.toMatchObject({ code: "forbidden" });
      await expect(ops.deleteMeeting(reader, meeting.id)).rejects.toMatchObject(
        {
          code: "forbidden",
        },
      );
      await expect(
        ops.addAgendaItem(reader, meeting.id, item()),
      ).rejects.toMatchObject({ code: "forbidden" });
      await expect(
        ops.setPresence(reader, meeting.id, []),
      ).rejects.toMatchObject({ code: "forbidden" });
      await expect(
        ops.addActionItem(reader, meeting.id, action(adminId)),
      ).rejects.toMatchObject({ code: "forbidden" });
      expect(await db.$count(boardMeeting)).toBe(1);
    });
  });

  describe("action item owner exception", () => {
    it("shows the owner only the item itself", async () => {
      const { ownerId, strangerId } = await setup();
      const mine = await listMyOpenActionItems(ownerId);
      expect(mine).toHaveLength(1);
      expect(Object.keys(mine[0]).toSorted()).toEqual([
        "description",
        "dueAt",
        "id",
        "status",
        "title",
      ]);
      expect(JSON.stringify(mine)).not.toMatch(
        /Poufne|tajn([eya]) (notatki|punkt|decyzja)/,
      );
      expect(await listMyOpenActionItems(strangerId)).toEqual([]);
    });

    it("does not open the meeting to the owner", async () => {
      const { owner, meeting } = await setup();
      await expect(getMeetingDetail(owner, meeting.id)).rejects.toMatchObject({
        code: "forbidden",
      });
      await expect(listMeetings(owner)).rejects.toMatchObject({
        code: "forbidden",
      });
      await expect(
        getMeetingsReport(owner, { from: null, to: null }),
      ).rejects.toMatchObject({ code: "forbidden" });
      await expect(
        ops.updateMeeting(owner, meeting.id, meetingValues()),
      ).rejects.toMatchObject({ code: "forbidden" });
    });

    it("lets the owner mark done and reopen, not cancel or edit", async () => {
      const { owner, created } = await setup();
      await ops.setActionItemStatus(owner, created.id, "done");
      expect(await actionItemStatus()).toBe("done");
      await ops.setActionItemStatus(owner, created.id, "open");
      await expect(
        ops.setActionItemStatus(owner, created.id, "cancelled"),
      ).rejects.toMatchObject({ code: "forbidden" });
      await expect(
        ops.updateActionItem(
          owner,
          created.id,
          action(owner.permissions.memberId, { title: "Inne" }),
        ),
      ).rejects.toMatchObject({ code: "forbidden" });
      await expect(
        ops.deleteActionItem(owner, created.id),
      ).rejects.toMatchObject({ code: "forbidden" });
      await db.update(boardMeetingActionItem).set({ status: "cancelled" });
      await expect(
        ops.setActionItemStatus(owner, created.id, "open"),
      ).rejects.toMatchObject({ code: "not_found" });
    });

    it("hides the item from other people, even from readers' status changes", async () => {
      const { stranger, created } = await setup();
      await expect(
        ops.setActionItemStatus(stranger, created.id, "done"),
      ).rejects.toMatchObject({ code: "not_found" });
      const reader = actorWith(stranger.permissions.memberId, "meetings:read");
      await expect(
        ops.setActionItemStatus(reader, created.id, "done"),
      ).rejects.toMatchObject({ code: "not_found" });
      expect(await actionItemStatus()).toBe("open");
    });
  });

  describe("meetings", () => {
    it("stores Warsaw wall time around the DST changes", async () => {
      for (const [date, time, utc] of [
        ["2026-03-28", "18:00", "2026-03-28T17:00:00.000Z"],
        ["2026-03-29", "18:00", "2026-03-29T16:00:00.000Z"],
        ["2026-10-24", "18:00", "2026-10-24T16:00:00.000Z"],
        ["2026-10-25", "18:00", "2026-10-25T17:00:00.000Z"],
      ]) {
        const created = await ops.createMeeting(
          admin,
          meetingValues({ date, time }),
        );
        expect(created.scheduledAt.toISOString()).toBe(utc);
        expect(toClubDateTimeInput(created.scheduledAt)).toBe(
          `${date}T${time}`,
        );
      }
    });

    it("refuses stale saves", async () => {
      const meeting = await ops.createMeeting(admin, meetingValues());
      const opened = meeting.updatedAt.toISOString();
      await ops.updateMeeting(
        admin,
        meeting.id,
        meetingValues({ title: "Tytuł A", loadedUpdatedAt: opened }),
      );
      await expect(
        ops.updateMeeting(
          admin,
          meeting.id,
          meetingValues({ title: "Tytuł B", loadedUpdatedAt: opened }),
        ),
      ).rejects.toMatchObject({ code: "conflict" });
      expect(await meetingTitle()).toBe("Tytuł A");
    });

    it("refuses stale agenda and action item saves", async () => {
      const meeting = await ops.createMeeting(admin, meetingValues());
      await ops.addAgendaItem(admin, meeting.id, item());
      await ops.addActionItem(admin, meeting.id, action(adminId));
      const detail = await getMeetingDetail(admin, meeting.id);
      const agenda = detail.agendaItems[0];
      const actionItem = detail.actionItems[0];
      const agendaOpened = agenda.updatedAt.toISOString();
      await ops.updateAgendaItem(
        admin,
        agenda.id,
        item({ title: "Nowy", loadedUpdatedAt: agendaOpened }),
      );
      await expect(
        ops.updateAgendaItem(
          admin,
          agenda.id,
          item({ title: "Stary", loadedUpdatedAt: agendaOpened }),
        ),
      ).rejects.toMatchObject({ code: "conflict" });
      const actionOpened = actionItem.updatedAt.toISOString();
      await ops.setActionItemStatus(admin, actionItem.id, "done");
      await expect(
        ops.updateActionItem(
          admin,
          actionItem.id,
          action(adminId, { loadedUpdatedAt: actionOpened }),
        ),
      ).rejects.toMatchObject({ code: "conflict" });
    });

    it("keeps the agenda ordered when moving and deleting", async () => {
      const meeting = await ops.createMeeting(admin, meetingValues());
      for (const title of ["Pa", "Pb", "Pc"]) {
        await ops.addAgendaItem(admin, meeting.id, item({ title }));
      }
      const titles = async () => agendaTitlesOf(meeting.id);
      expect(await titles()).toEqual(["Pa", "Pb", "Pc"]);
      const [a, b, c] = await agendaItemsOf(meeting.id);
      await ops.moveAgendaItem(admin, c.id, "up");
      expect(await titles()).toEqual(["Pa", "Pc", "Pb"]);
      await ops.moveAgendaItem(admin, a.id, "up");
      expect(await titles()).toEqual(["Pa", "Pc", "Pb"]);
      await ops.moveAgendaItem(admin, a.id, "down");
      expect(await titles()).toEqual(["Pc", "Pa", "Pb"]);
      await ops.deleteAgendaItem(admin, c.id);
      await ops.addAgendaItem(admin, meeting.id, item({ title: "Pd" }));
      expect(await titles()).toEqual(["Pa", "Pb", "Pd"]);
      expect(b.title).toBe("Pb");
    });

    it("rejects an agenda item of another meeting on an action item", async () => {
      const first = await ops.createMeeting(admin, meetingValues());
      const second = await ops.createMeeting(admin, meetingValues());
      await ops.addAgendaItem(admin, first.id, item());
      const [agenda] = await agendaItemsOf(first.id);
      await expect(
        ops.addActionItem(
          admin,
          second.id,
          action(adminId, { agendaItemId: agenda.id }),
        ),
      ).rejects.toMatchObject({ code: "invalid" });
    });

    it("marks attendance in bulk and clears it", async () => {
      const a = await createMemberWithoutGrants();
      const b = await createMemberWithoutGrants();
      const meeting = await ops.createMeeting(
        admin,
        meetingValues({ attendeeIds: [a, b] }),
      );
      await ops.setPresence(admin, meeting.id, [
        { memberId: a, presence: "present" },
        { memberId: b, presence: "excused" },
      ]);
      await ops.setPresence(admin, meeting.id, [
        { memberId: b, presence: null },
      ]);
      const rows = await db.select().from(boardMeetingAttendee);
      expect(rows.find((row) => row.memberId === a)?.presence).toBe("present");
      expect(rows.find((row) => row.memberId === b)?.presence).toBeNull();
      await expect(
        ops.setPresence(admin, meeting.id, [
          { memberId: adminId, presence: "present" },
        ]),
      ).rejects.toMatchObject({ code: "not_found" });
    });

    it("keeps meetings when a member is deleted", async () => {
      const gone = await createMemberWithoutGrants();
      const meeting = await ops.createMeeting(
        admin,
        meetingValues({ attendeeIds: [gone] }),
      );
      await ops.addAgendaItem(admin, meeting.id, item({ ownerMemberId: gone }));
      await ops.addActionItem(admin, meeting.id, action(gone));
      await db.delete(member).where(eq(member.id, gone));
      const detail = await getMeetingDetail(admin, meeting.id);
      expect(detail.attendees).toHaveLength(0);
      expect(detail.agendaItems[0].ownerMemberId).toBeNull();
      expect(detail.actionItems[0].ownerMemberId).toBeNull();
    });

    it("deletes a meeting with all of its parts", async () => {
      const meeting = await ops.createMeeting(
        admin,
        meetingValues({ attendeeIds: [adminId] }),
      );
      await ops.addAgendaItem(admin, meeting.id, item());
      await ops.addActionItem(admin, meeting.id, action(adminId));
      await ops.deleteMeeting(admin, meeting.id);
      expect(await db.$count(boardMeetingAttendee)).toBe(0);
      expect(await db.$count(boardMeetingActionItem)).toBe(0);
      await expect(ops.deleteMeeting(admin, meeting.id)).rejects.toMatchObject({
        code: "not_found",
      });
    });
  });

  describe("attendance history on the profile", () => {
    it("shows marked, non-cancelled attendance to the person and to readers only", async () => {
      const person = await createMemberWithoutGrants();
      const other = await createMemberWithoutGrants();
      const held = await ops.createMeeting(
        admin,
        meetingValues({ title: "Odbyte", attendeeIds: [person] }),
      );
      const called = await ops.createMeeting(
        admin,
        meetingValues({
          title: "Odwołane",
          status: "cancelled",
          attendeeIds: [person],
        }),
      );
      const unmarked = await ops.createMeeting(
        admin,
        meetingValues({ title: "Bez oznaczeń", attendeeIds: [person] }),
      );
      await ops.setPresence(admin, held.id, [
        { memberId: person, presence: "present" },
      ]);
      await ops.setPresence(admin, called.id, [
        { memberId: person, presence: "present" },
      ]);
      expect(unmarked.id).toBeTruthy();

      const own = await getMemberAttendanceHistory(actorWith(person), person);
      expect(own.map(({ title }) => title)).toEqual(["Odbyte"]);
      expect(Object.keys(own[0]).toSorted()).toEqual([
        "meetingId",
        "presence",
        "scheduledAt",
        "title",
        "type",
      ]);
      expect(await getMemberAttendanceHistory(admin, person)).toHaveLength(1);
      expect(
        await getMemberAttendanceHistory(actorWith(other), person),
      ).toEqual([]);
    });
  });

  describe("report", () => {
    it("counts attendance by type without cancelled meetings, plus open items and follow-ups", async () => {
      const a = await createMemberWithoutGrants();
      const b = await createMemberWithoutGrants();
      await db
        .update(member)
        .set({ fullName: "Ala Aaa" })
        .where(eq(member.id, a));
      await db
        .update(member)
        .set({ fullName: "Bartek Bbb" })
        .where(eq(member.id, b));

      const m1 = await ops.createMeeting(
        admin,
        meetingValues({ title: "M1", date: "2026-03-10", attendeeIds: [a, b] }),
      );
      const m2 = await ops.createMeeting(
        admin,
        meetingValues({
          title: "M2",
          type: "strategic",
          date: "2026-04-10",
          attendeeIds: [a, b],
        }),
      );
      const m3 = await ops.createMeeting(
        admin,
        meetingValues({ title: "M3", date: "2026-05-10", attendeeIds: [a] }),
      );
      const cancelled = await ops.createMeeting(
        admin,
        meetingValues({
          title: "Odwołane",
          status: "cancelled",
          date: "2026-03-20",
          attendeeIds: [a, b],
        }),
      );
      const outside = await ops.createMeeting(
        admin,
        meetingValues({ title: "Poza", date: "2025-01-10", attendeeIds: [a] }),
      );

      await ops.setPresence(admin, m1.id, [
        { memberId: a, presence: "present" },
        { memberId: b, presence: "absent" },
      ]);
      await ops.setPresence(admin, m2.id, [
        { memberId: a, presence: "present" },
        { memberId: b, presence: "excused" },
      ]);
      await ops.setPresence(admin, cancelled.id, [
        { memberId: a, presence: "absent" },
      ]);
      await ops.setPresence(admin, outside.id, [
        { memberId: a, presence: "absent" },
      ]);
      expect(m3.id).toBeTruthy();

      await ops.addAgendaItem(
        admin,
        m1.id,
        item({
          title: "Budżet",
          decisionNotes: "zatwierdzony",
          needsFollowUp: true,
        }),
      );
      await ops.addAgendaItem(admin, m1.id, item({ title: "Bez follow-upu" }));
      await ops.addAgendaItem(
        admin,
        cancelled.id,
        item({ title: "Z odwołanego", needsFollowUp: true }),
      );
      await ops.addActionItem(
        admin,
        m1.id,
        action(a, { title: "Po terminie", dueAt: "2020-01-01" }),
      );
      await ops.addActionItem(
        admin,
        m1.id,
        action(b, { title: "Zrobione", status: "done" }),
      );
      await ops.addActionItem(
        admin,
        m2.id,
        action(b, { title: "Na przyszłość", dueAt: "2999-01-01" }),
      );
      await ops.addActionItem(
        admin,
        cancelled.id,
        action(a, { title: "Z odwołanego" }),
      );
      await ops.addActionItem(
        admin,
        outside.id,
        action(a, { title: "Poza okresem" }),
      );

      const report = await getMeetingsReport(
        admin,
        { from: new Date(2026, 0, 1), to: new Date(2027, 0, 1) },
        REPORT_NOW,
      );
      expect(report.meetingCount).toBe(3);
      const [ala, bartek] = report.attendance;
      expect(ala.memberName).toBe("Ala Aaa");
      expect(ala.byType.board).toEqual({
        invited: 2,
        present: 1,
        absent: 0,
        excused: 0,
      });
      expect(ala.byType.strategic).toEqual({
        invited: 1,
        present: 1,
        absent: 0,
        excused: 0,
      });
      expect(ala.total).toEqual({
        invited: 3,
        present: 2,
        absent: 0,
        excused: 0,
      });
      expect(bartek.total).toEqual({
        invited: 2,
        present: 0,
        absent: 1,
        excused: 1,
      });
      expect(report.actionItems.map(({ title }) => title)).toEqual([
        "Po terminie",
        "Na przyszłość",
      ]);
      expect(report.followUps.map(({ title }) => title)).toEqual(["Budżet"]);

      const all = await getMeetingsReport(
        admin,
        { from: null, to: null },
        REPORT_NOW,
      );
      expect(all.meetingCount).toBe(4);
      expect(all.actionItems.map(({ title }) => title)).toContain(
        "Poza okresem",
      );
    });
  });

  describe("review fixes", () => {
    it("bulk presence leaves marks made meanwhile alone", async () => {
      const a = await createMemberWithoutGrants();
      const b = await createMemberWithoutGrants();
      const meeting = await ops.createMeeting(
        admin,
        meetingValues({ attendeeIds: [a, b] }),
      );
      await ops.setPresence(admin, meeting.id, [
        { memberId: a, presence: "absent" },
      ]);
      await ops.setPresence(
        admin,
        meeting.id,
        [
          { memberId: a, presence: "present" },
          { memberId: b, presence: "present" },
        ],
        { onlyUnmarked: true },
      );
      const rows = await db.select().from(boardMeetingAttendee);
      expect(rows.find((row) => row.memberId === a)?.presence).toBe("absent");
      expect(rows.find((row) => row.memberId === b)?.presence).toBe("present");
    });

    it("hides action items of a cancelled meeting from their owners until it is restored", async () => {
      const ownerId = await createMemberWithoutGrants();
      const meeting = await ops.createMeeting(admin, meetingValues());
      await ops.addActionItem(admin, meeting.id, action(ownerId));
      const [created] = await db.select().from(boardMeetingActionItem);
      const owner = actorWith(ownerId);
      expect(await listMyOpenActionItems(ownerId)).toHaveLength(1);

      await db
        .update(boardMeeting)
        .set({ status: "cancelled" })
        .where(eq(boardMeeting.id, meeting.id));
      expect(await listMyOpenActionItems(ownerId)).toEqual([]);
      await expect(
        ops.setActionItemStatus(owner, created.id, "done"),
      ).rejects.toMatchObject({ code: "not_found" });
      expect(await actionItemStatus()).toBe("open");

      await db
        .update(boardMeeting)
        .set({ status: "planned" })
        .where(eq(boardMeeting.id, meeting.id));
      expect(await listMyOpenActionItems(ownerId)).toHaveLength(1);
      await ops.setActionItemStatus(owner, created.id, "done");
      expect(await actionItemStatus()).toBe("done");
    });

    it("counts only meetings that already started or were completed in attendance", async () => {
      const a = await createMemberWithoutGrants();
      const now = new Date("2026-06-15T12:00:00Z");
      const make = async (
        title: string,
        date: string,
        status: "planned" | "completed",
      ) => {
        const created = await ops.createMeeting(
          admin,
          meetingValues({ title, date, status, attendeeIds: [a] }),
        );
        await ops.addAgendaItem(
          admin,
          created.id,
          item({ needsFollowUp: true }),
        );
        await ops.addActionItem(admin, created.id, action(a, { title }));
        return created;
      };
      const past = await make("Było", "2026-06-01", "planned");
      await make("Będzie", "2026-07-01", "planned");
      await make("Odbyte z wyprzedzeniem", "2026-08-01", "completed");
      await ops.setPresence(admin, past.id, [
        { memberId: a, presence: "present" },
      ]);

      const report = await getMeetingsReport(
        admin,
        { from: null, to: null },
        now,
      );
      expect(report.meetingCount).toBe(2);
      const person = report.attendance.find(({ memberId }) => memberId === a);
      expect(person?.total.invited).toBe(2);
      expect(report.actionItems).toHaveLength(3);
      expect(report.followUps).toHaveLength(3);
    });

    it("keeps agenda positions unique under concurrent changes and orders ties by id", async () => {
      const meeting = await ops.createMeeting(admin, meetingValues());
      await Promise.all(
        ["Pa", "Pb", "Pc", "Pd", "Pe"].map(async (title) =>
          ops.addAgendaItem(admin, meeting.id, item({ title })),
        ),
      );
      const items = await agendaItemsOf(meeting.id);
      expect(items.map(({ position }) => position)).toEqual([0, 1, 2, 3, 4]);
      await Promise.all(
        items
          .slice(0, 3)
          .map(async ({ id }) => ops.deleteAgendaItem(admin, id)),
      );
      const rest = await agendaItemsOf(meeting.id);
      expect(rest.map(({ position }) => position)).toEqual([0, 1]);

      await db
        .update(boardMeetingAgendaItem)
        .set({ position: 0 })
        .where(eq(boardMeetingAgendaItem.meetingId, meeting.id));
      const tied = await agendaItemsOf(meeting.id);
      expect(tied.map(({ id }) => id)).toEqual(
        tied.map(({ id }) => id).toSorted(),
      );
    });
  });
});
