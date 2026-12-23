import type { AnyPgColumn } from "drizzle-orm/pg-core";
import { boolean, pgTable, text, timestamp, unique } from "drizzle-orm/pg-core";

import { user } from "@/db/auth-schema";

import { id } from "./columns.helpers";
import { emailKindEnum, memberStatusEnum } from "./enums";

export const member = pgTable("member", {
  id: id(),
  userId: text("user_id")
    .unique()
    .references(() => user.id, { onDelete: "set null" }),
  parentId: text("parent_id").references((): AnyPgColumn => member.id, {
    onDelete: "set null",
  }),
  fullName: text("full_name").notNull(),
  githubUsername: text("github_username"),
  // What was typed in a form or recruitment sheet, used only to propose a
  // match with a Discord account; the real link is `external_account`.
  discordHandleHint: text("discord_handle_hint"),
  facebookUrl: text("facebook_url"),
  linkedinUrl: text("linkedin_url"),
  instagramUrl: text("instagram_url"),
  websiteUrl: text("website_url"),
  photoUrl: text("photo_url"),
  studentIndex: text("student_index"),
  studyDepartment: text("study_department"),
  studyField: text("study_field"),
  studyYear: text("study_year"),
  bio: text("bio"),
  status: memberStatusEnum("status").notNull().default("active"),
  // Consent to appear publicly (website, docs, READMEs).
  showOnWebsite: boolean("show_on_website").notNull().default(false),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

// Board-only notes live outside `member` so no generic read of member rows
// (e.g. the public API's `include`) can ever reach them.
export const memberHrNote = pgTable("member_hr_note", {
  memberId: text("member_id")
    .primaryKey()
    .references(() => member.id, { onDelete: "cascade" }),
  content: text("content").notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export const memberEmail = pgTable(
  "member_email",
  {
    id: id(),
    memberId: text("member_id")
      .notNull()
      .references(() => member.id, { onDelete: "cascade" }),
    email: text("email").notNull(),
    kind: emailKindEnum("kind").notNull().default("notification"),
    verifiedAt: timestamp("verified_at"),
  },
  (table) => [unique("member_email_email_unique").on(table.email)],
);
