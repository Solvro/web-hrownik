import {
  index,
  integer,
  pgTable,
  text,
  timestamp,
  unique,
} from "drizzle-orm/pg-core";

import { id } from "./columns.helpers";
import {
  apiAuditOutcomeEnum,
  apiAuditSourceEnum,
  apiKeyAccessEnum,
} from "./enums";
import { member } from "./members";

export const apiKey = pgTable("api_key", {
  id: id(),
  name: text("name").notNull(),
  // sha256 of the raw secret — the raw value is only ever shown once, at
  // creation, and is never persisted.
  keyHash: text("key_hash").notNull().unique(),
  // First few characters of the raw secret, kept so the key can be
  // recognized in the list without exposing enough to forge a match.
  keyPrefix: text("key_prefix").notNull(),
  // Keys issued before writes existed stay read-only (the column default).
  access: apiKeyAccessEnum("access").notNull().default("read"),
  // The key acts on this member's behalf, with their current permissions.
  createdByMemberId: text("created_by_member_id").references(() => member.id, {
    onDelete: "set null",
  }),
  requestCount: integer("request_count").notNull().default(0),
  lastUsedAt: timestamp("last_used_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

// Per-resource breakdown of apiKey.requestCount (e.g. "members", "projects",
// "sections") — one row is upserted per key/resource pair on first use.
export const apiKeyEndpointStat = pgTable(
  "api_key_endpoint_stat",
  {
    id: id(),
    apiKeyId: text("api_key_id")
      .notNull()
      .references(() => apiKey.id, { onDelete: "cascade" }),
    resource: text("resource").notNull(),
    requestCount: integer("request_count").notNull().default(0),
    lastUsedAt: timestamp("last_used_at"),
  },
  (table) => [
    unique("api_key_endpoint_stat_key_resource_unique").on(
      table.apiKeyId,
      table.resource,
    ),
  ],
);

// Who changed what through the API or MCP. Names of the changed fields only:
// values would copy personal data. Key name and prefix outlive the key.
export const apiAuditEvent = pgTable(
  "api_audit_event",
  {
    id: id(),
    source: apiAuditSourceEnum("source").notNull(),
    apiKeyId: text("api_key_id").references(() => apiKey.id, {
      onDelete: "set null",
    }),
    apiKeyName: text("api_key_name").notNull(),
    apiKeyPrefix: text("api_key_prefix").notNull(),
    actorMemberId: text("actor_member_id").references(() => member.id, {
      onDelete: "set null",
    }),
    command: text("command").notNull(),
    entityType: text("entity_type").notNull(),
    entityId: text("entity_id"),
    changedFields: text("changed_fields").array().notNull(),
    outcome: apiAuditOutcomeEnum("outcome").notNull(),
    errorCode: text("error_code"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (table) => [
    index("api_audit_event_created_at_idx").on(table.createdAt),
    index("api_audit_event_api_key_id_idx").on(table.apiKeyId),
    index("api_audit_event_entity_idx").on(table.entityType, table.entityId),
  ],
);
