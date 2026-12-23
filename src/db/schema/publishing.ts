import {
  boolean,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
} from "drizzle-orm/pg-core";

import { id } from "./columns.helpers";

export interface PublishedPerson {
  memberId: string;
  /** Full name and roles. */
  name: boolean;
  login: string | null;
}

/** What HRownik last wrote to one repository it publishes to. */
export const publicationTarget = pgTable(
  "publication_target",
  {
    id: id(),
    repository: text("repository").notNull(),
    lastCommitSha: text("last_commit_sha"),
    lastUrl: text("last_url"),
    // Set while the change waits in a pull request.
    pullRequestNumber: integer("pull_request_number"),
    // Of the last content published; unchanged data needs no GitHub calls.
    contentHash: text("content_hash"),
    lastError: text("last_error"),
    // As seen at the last attempt; decides whose names may be in the file.
    repositoryPrivate: boolean("repository_private"),
    /** Who the file shows, so that withdrawals can be acted on. */
    published: jsonb("published")
      .$type<PublishedPerson[]>()
      .default([])
      .notNull(),
    // An automatic update that found no markers; not retried until it differs.
    skippedHash: text("skipped_hash"),
    skippedReason: text("skipped_reason"),
    /** Why personal data that should be gone may still be there. */
    removalProblem: text("removal_problem"),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (table) => [
    unique("publication_target_repository_unique").on(table.repository),
  ],
);
