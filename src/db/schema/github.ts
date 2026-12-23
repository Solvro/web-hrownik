import { sql } from "drizzle-orm";
import {
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
} from "drizzle-orm/pg-core";

import { id } from "./columns.helpers";
import {
  accessSubjectTypeEnum,
  activityTypeEnum,
  repositoryGithubStatusEnum,
  teamRepositoryPermissionEnum,
} from "./enums";
import { member } from "./members";
import { project, team } from "./projects";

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
    // "0" is a legacy unknown ID, not an actual repository identity.
    uniqueIndex("project_repository_github_repo_id_unique")
      .on(table.githubRepoId)
      .where(sql`${table.githubRepoId} <> '0'`),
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
    // What the team's GitHub team should be allowed on the repository.
    // `admin` is never granted by HRownik.
    permission: teamRepositoryPermissionEnum("permission")
      .notNull()
      .default("push"),
  },
  (table) => [
    unique("team_repository_team_repo_unique").on(
      table.teamId,
      table.projectRepositoryId,
    ),
  ],
);

/**
 * What GitHub says each team may do on each repository (the team's own
 * assignment; inheritance through parent teams is computed on read).
 * Replaced as a whole by every full scan.
 */
export const githubTeamRepoPermission = pgTable(
  "github_team_repo_permission",
  {
    id: id(),
    // access_target.external_id of the team / numeric id of the repository.
    teamId: text("team_id").notNull(),
    repoId: text("repo_id").notNull(),
    permission: text("permission").notNull(),
    seenAt: timestamp("seen_at").defaultNow().notNull(),
  },
  (table) => [
    unique("github_team_repo_permission_unique").on(table.teamId, table.repoId),
  ],
);

/**
 * Team slugs the retired `github_team_slug` columns held, kept until the
 * board maps (or discards) them on /settings/github/teams.
 */
export const githubLegacyTeamSlug = pgTable("github_legacy_team_slug", {
  id: id(),
  subjectType: accessSubjectTypeEnum("subject_type").notNull(),
  // team or role_definition id; not a foreign key, it points at two tables.
  subjectId: text("subject_id").notNull(),
  slug: text("slug").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});
