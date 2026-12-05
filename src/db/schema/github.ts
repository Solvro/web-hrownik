import { pgTable, text, timestamp, unique } from "drizzle-orm/pg-core";

import { id } from "./columns.helpers";
import { activityTypeEnum, repositoryGithubStatusEnum } from "./enums";
import { member } from "./members";
import { project, team } from "./projects";

export const githubExternalContributor = pgTable(
  "github_external_contributor",
  {
    id: id(),
    githubLogin: text("github_login").notNull(),
    type: text("type").notNull().default("external_contributor"),
    notedAt: timestamp("noted_at").defaultNow().notNull(),
  },
  (table) => [
    unique("github_external_contributor_login_unique").on(table.githubLogin),
  ],
);

export const projectRepository = pgTable(
  "project_repository",
  {
    id: id(),
    projectId: text("project_id")
      .notNull()
      .references(() => project.id, { onDelete: "cascade" }),
    githubRepoFullName: text("github_repo_full_name").notNull(),
    githubRepoId: text("github_repo_id").notNull(),
    // Mirrors the repository's state on GitHub (kept up to date by the
    // `repository` webhook event and the activity backfill).
    githubStatus: repositoryGithubStatusEnum("github_status")
      .notNull()
      .default("active"),
    githubStatusChangedAt: timestamp("github_status_changed_at"),
    addedAt: timestamp("added_at").defaultNow().notNull(),
  },
  (table) => [
    unique("project_repository_full_name_unique").on(table.githubRepoFullName),
  ],
);

export const githubActivityEvent = pgTable(
  "github_activity_event",
  {
    id: id(),
    projectRepositoryId: text("project_repository_id")
      .notNull()
      .references(() => projectRepository.id, { onDelete: "cascade" }),
    // Denormalized from projectRepository.projectId: a repo belongs to
    // exactly one project, and this avoids a join for project-level queries.
    projectId: text("project_id")
      .notNull()
      .references(() => project.id, { onDelete: "cascade" }),
    memberId: text("member_id").references(() => member.id, {
      onDelete: "set null",
    }),
    // Real GitHub login only. Null for commits whose author isn't linked to a
    // GitHub account — the git author name/email below identify them instead.
    githubLogin: text("github_login"),
    authorName: text("author_name"),
    authorEmail: text("author_email"),
    type: activityTypeEnum("type").notNull(),
    // Commit SHA, or PR/issue number — used to dedupe on re-sync.
    externalId: text("external_id").notNull(),
    occurredAt: timestamp("occurred_at").notNull(),
    url: text("url").notNull(),
    // Commit message (first line) / PR or issue title. Nullable because
    // rows written before this column existed don't have it backfilled.
    title: text("title"),
  },
  (table) => [
    unique("github_activity_event_dedupe_unique").on(
      table.projectRepositoryId,
      table.type,
      table.externalId,
    ),
  ],
);

export const teamRepository = pgTable(
  "team_repository",
  {
    id: id(),
    teamId: text("team_id")
      .notNull()
      .references(() => team.id, { onDelete: "cascade" }),
    projectRepositoryId: text("project_repository_id")
      .notNull()
      .references(() => projectRepository.id, { onDelete: "cascade" }),
  },
  (table) => [
    unique("team_repository_team_repo_unique").on(
      table.teamId,
      table.projectRepositoryId,
    ),
  ],
);
