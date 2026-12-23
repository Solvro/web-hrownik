import {
  boolean,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
} from "drizzle-orm/pg-core";

import { id } from "./columns.helpers";
import {
  meetingActionStatusEnum,
  meetingPresenceEnum,
  meetingStatusEnum,
  meetingTypeEnum,
} from "./enums";
import { member } from "./members";

export const boardMeeting = pgTable(
  "board_meeting",
  {
    id: id(),
    title: text("title").notNull(),
    type: meetingTypeEnum("type").notNull().default("board"),
    status: meetingStatusEnum("status").notNull().default("planned"),
    scheduledAt: timestamp("scheduled_at").notNull(),
    summary: text("summary"),
    createdByMemberId: text("created_by_member_id").references(
      () => member.id,
      { onDelete: "set null" },
    ),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (table) => [index("board_meeting_scheduled_at_idx").on(table.scheduledAt)],
);

// A person's attendance is removed together with the person; the meeting stays.
export const boardMeetingAttendee = pgTable(
  "board_meeting_attendee",
  {
    meetingId: text("meeting_id")
      .notNull()
      .references(() => boardMeeting.id, { onDelete: "cascade" }),
    memberId: text("member_id")
      .notNull()
      .references(() => member.id, { onDelete: "cascade" }),
    // Null until somebody marks it.
    presence: meetingPresenceEnum("presence"),
  },
  (table) => [
    primaryKey({ columns: [table.meetingId, table.memberId] }),
    index("board_meeting_attendee_member_idx").on(table.memberId),
  ],
);

export const boardMeetingAgendaItem = pgTable(
  "board_meeting_agenda_item",
  {
    id: id(),
    meetingId: text("meeting_id")
      .notNull()
      .references(() => boardMeeting.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    description: text("description"),
    ownerMemberId: text("owner_member_id").references(() => member.id, {
      onDelete: "set null",
    }),
    position: integer("position").notNull(),
    decisionNotes: text("decision_notes"),
    // The decision still needs doing something; listed in the report.
    needsFollowUp: boolean("needs_follow_up").notNull().default(false),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (table) => [
    index("board_meeting_agenda_item_meeting_idx").on(table.meetingId),
  ],
);

export const boardMeetingActionItem = pgTable(
  "board_meeting_action_item",
  {
    id: id(),
    meetingId: text("meeting_id")
      .notNull()
      .references(() => boardMeeting.id, { onDelete: "cascade" }),
    agendaItemId: text("agenda_item_id").references(
      () => boardMeetingAgendaItem.id,
      { onDelete: "set null" },
    ),
    title: text("title").notNull(),
    description: text("description"),
    ownerMemberId: text("owner_member_id").references(() => member.id, {
      onDelete: "set null",
    }),
    // A day, stored as local midnight (see form-dates).
    dueAt: timestamp("due_at"),
    status: meetingActionStatusEnum("status").notNull().default("open"),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (table) => [
    index("board_meeting_action_item_meeting_idx").on(table.meetingId),
    index("board_meeting_action_item_owner_idx").on(table.ownerMemberId),
  ],
);
