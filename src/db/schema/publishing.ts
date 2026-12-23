import { integer, pgTable, text, timestamp, unique } from "drizzle-orm/pg-core";

import { id } from "./columns.helpers";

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
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (table) => [
    unique("publication_target_repository_unique").on(table.repository),
  ],
);
