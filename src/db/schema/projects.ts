import {
  boolean,
  integer,
  pgTable,
  text,
  timestamp,
} from "drizzle-orm/pg-core";

import { id } from "./columns.helpers";
import { projectStatusEnum, projectVisibilityEnum } from "./enums";
import { member } from "./members";
import { roleDefinition } from "./roles";

export const project = pgTable("project", {
  id: id(),
  name: text("name").notNull(),
  slug: text("slug").notNull().unique(),
  status: projectStatusEnum("status").notNull().default("active"),
  visibility: projectVisibilityEnum("visibility").notNull().default("internal"),
  productionUrl: text("production_url"),
  driveFolderUrl: text("drive_folder_url"),
  projectCardDriveUrl: text("project_card_drive_url"),
  reportDriveUrl: text("report_drive_url"),
  githubProjectNodeId: text("github_project_node_id"),
  githubProjectNumber: integer("github_project_number"),
  githubProjectTitle: text("github_project_title"),
  githubProjectUrl: text("github_project_url"),
  startedAt: timestamp("started_at"),
  leaderboardLimit: integer("leaderboard_limit").notNull().default(5),
  leaderboardIncludeExternal: boolean("leaderboard_include_external")
    .notNull()
    .default(true),
  leaderboardIncludeBots: boolean("leaderboard_include_bots")
    .notNull()
    .default(false),
  endedAt: timestamp("ended_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export const projectStatus = pgTable("project_status_history", {
  id: id(),
  projectId: text("project_id")
    .notNull()
    .references(() => project.id, { onDelete: "cascade" }),
  status: projectStatusEnum("status").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const team = pgTable("team", {
  id: id(),
  projectId: text("project_id")
    .notNull()
    .references(() => project.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
});

export const teamMember = pgTable("team_member", {
  id: id(),
  teamId: text("team_id")
    .notNull()
    .references(() => team.id, { onDelete: "cascade" }),
  memberId: text("member_id")
    .notNull()
    .references(() => member.id, { onDelete: "cascade" }),
  // Must point at a role_definition with scope = "project_team" — enforced in
  // the application layer, same convention as role_assignment's scope matching.
  roleDefinitionId: text("role_definition_id")
    .notNull()
    .references(() => roleDefinition.id, { onDelete: "restrict" }),
  joinedAt: timestamp("joined_at").defaultNow().notNull(),
  leftAt: timestamp("left_at"),
});
