import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
} from "drizzle-orm/pg-core";

import type {
  AccessEventSubject,
  AccessSubjectSnapshot,
  AccountSnapshot,
  MatchHint,
  OperationPayload,
} from "@/lib/access/types";

import { id } from "./columns.helpers";
import {
  accessBatchStatusEnum,
  accessEventResultEnum,
  accessExceptionKindEnum,
  accessLinkRequestStatusEnum,
  accessOperationKindEnum,
  accessOperationStatusEnum,
  accessProviderEnum,
  accessScanKindEnum,
  accessScanStatusEnum,
  accessSubjectTypeEnum,
  accessTargetKindEnum,
  externalAccountDispositionEnum,
  externalAccountLinkSourceEnum,
  externalMembershipSourceEnum,
  externalMembershipStateEnum,
  memberStatusEnum,
} from "./enums";
import { member } from "./members";

/**
 * „Who" → „what": members matching the subject are expected to hold the
 * target. Targets are referenced by their platform id (`target_id`), the
 * same key the snapshot in `external_membership` uses.
 */
export const accessRule = pgTable(
  "access_rule",
  {
    id: id(),
    provider: accessProviderEnum("provider").notNull(),
    subjectType: accessSubjectTypeEnum("subject_type").notNull(),
    // section / role_definition / team / project id. Not a foreign key: it
    // points at a different table per subject type, so a rule whose subject
    // was deleted simply stops matching anyone.
    subjectId: text("subject_id"),
    // Only for subject_type = 'member_status'.
    statuses: memberStatusEnum("statuses").array(),
    targetKind: accessTargetKindEnum("target_kind").notNull(),
    targetId: text("target_id").notNull(),
    // Name cached from the platform, shown when the target is unavailable.
    targetLabel: text("target_label"),
    accessLevel: text("access_level"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    createdByMemberId: text("created_by_member_id").references(
      () => member.id,
      { onDelete: "set null" },
    ),
  },
  (table) => [
    unique("access_rule_subject_target_unique")
      .on(
        table.provider,
        table.subjectType,
        table.subjectId,
        table.targetKind,
        table.targetId,
      )
      .nullsNotDistinct(),
    check(
      "access_rule_subject_check",
      sql`(${table.subjectType} = 'member_status' AND ${table.subjectId} IS NULL AND cardinality(${table.statuses}) > 0) OR (${table.subjectType} <> 'member_status' AND ${table.subjectId} IS NOT NULL AND ${table.statuses} IS NULL)`,
    ),
  ],
);

/**
 * Cached catalogue of platform targets (Discord roles, GitHub teams, …),
 * refreshed by every full scan. Used by pickers, delegation and warnings
 * about targets deleted on the platform.
 */
export const accessTarget = pgTable(
  "access_target",
  {
    id: id(),
    provider: accessProviderEnum("provider").notNull(),
    kind: accessTargetKindEnum("kind").notNull(),
    externalId: text("external_id").notNull(),
    label: text("label").notNull(),
    parentExternalId: text("parent_external_id"),
    // Provider-specific details, e.g. a Discord role's permission bitfield
    // and position or a GitHub team's privacy.
    metadata: jsonb("metadata")
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    // Whether the bot/app can change who holds the target.
    manageable: boolean("manageable").notNull().default(true),
    delegationDisabled: boolean("delegation_disabled").notNull().default(false),
    // Set when the last full scan didn't see the target any more.
    deletedAt: timestamp("deleted_at"),
    seenAt: timestamp("seen_at"),
  },
  (table) => [
    unique("access_target_provider_kind_external_id_unique").on(
      table.provider,
      table.kind,
      table.externalId,
    ),
  ],
);

/** Inventory of platform accounts; one with `member_id` is that member's identity. */
export const externalAccount = pgTable(
  "external_account",
  {
    id: id(),
    provider: accessProviderEnum("provider").notNull(),
    // Discord snowflake / GitHub numeric user id / Google e-mail address.
    externalId: text("external_id").notNull(),
    handle: text("handle"),
    displayName: text("display_name"),
    avatarUrl: text("avatar_url"),
    memberId: text("member_id").references(() => member.id, {
      onDelete: "set null",
    }),
    disposition: externalAccountDispositionEnum("disposition")
      .notNull()
      .default("unmatched"),
    linkSource: externalAccountLinkSourceEnum("link_source"),
    ignoreReason: text("ignore_reason"),
    // Bots and platform owners are never suggested for removal.
    isBot: boolean("is_bot").notNull().default(false),
    isOwner: boolean("is_owner").notNull().default(false),
    // Hints from the provider for matching the account to a member.
    matchHints: jsonb("match_hints").$type<MatchHint[]>().notNull().default([]),
    metadata: jsonb("metadata")
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    firstSeenAt: timestamp("first_seen_at").defaultNow().notNull(),
    lastSeenAt: timestamp("last_seen_at"),
  },
  (table) => [
    unique("external_account_provider_external_id_unique").on(
      table.provider,
      table.externalId,
    ),
    unique("external_account_member_provider_unique").on(
      table.memberId,
      table.provider,
    ),
    // Unlinking (including the FK's set null when a member is deleted) is
    // turned into `unmatched` by a trigger defined in the migration.
    check(
      "external_account_link_check",
      sql`(${table.memberId} IS NOT NULL) = (${table.disposition} = 'linked')`,
    ),
    index("external_account_provider_disposition_idx").on(
      table.provider,
      table.disposition,
    ),
  ],
);

/** Snapshot of the actual state: what each account holds on the platform. */
export const externalMembership = pgTable(
  "external_membership",
  {
    id: id(),
    externalAccountId: text("external_account_id")
      .notNull()
      .references(() => externalAccount.id, { onDelete: "cascade" }),
    // Denormalized from the account so a scan can replace one provider's
    // snapshot with a single statement.
    provider: accessProviderEnum("provider").notNull(),
    targetKind: accessTargetKindEnum("target_kind").notNull(),
    targetId: text("target_id").notNull(),
    state: externalMembershipStateEnum("state").notNull(),
    accessLevel: text("access_level"),
    // Drive permission id / GitHub invitation id.
    externalRef: text("external_ref"),
    // Invitation expiry.
    expiresAt: timestamp("expires_at"),
    // E.g. why a GitHub invitation failed.
    detail: text("detail"),
    seenVia: externalMembershipSourceEnum("seen_via").notNull(),
    seenAt: timestamp("seen_at").defaultNow().notNull(),
  },
  (table) => [
    unique("external_membership_account_target_unique").on(
      table.externalAccountId,
      table.targetKind,
      table.targetId,
    ),
    index("external_membership_provider_target_idx").on(
      table.provider,
      table.targetKind,
      table.targetId,
    ),
  ],
);

/**
 * A deliberate deviation from the rules: `keep` protects existing access,
 * `skip` stops it from being granted. A target of the platform's root kind
 * (guild/org) covers every target of that platform.
 */
export const accessException = pgTable(
  "access_exception",
  {
    id: id(),
    provider: accessProviderEnum("provider").notNull(),
    externalAccountId: text("external_account_id").references(
      () => externalAccount.id,
      { onDelete: "cascade" },
    ),
    memberId: text("member_id").references(() => member.id, {
      onDelete: "cascade",
    }),
    // For target-to-target access: the platform id of the group holding it,
    // e.g. the GitHub team whose repository permission is kept as it is.
    granteeTargetId: text("grantee_target_id"),
    // What the board saw when keeping such a permission (null = no access).
    // The difference comes back once either of them changes.
    keptLevel: text("kept_level"),
    expectedLevel: text("expected_level"),
    targetKind: accessTargetKindEnum("target_kind").notNull(),
    targetId: text("target_id").notNull(),
    kind: accessExceptionKindEnum("kind").notNull(),
    reason: text("reason").notNull(),
    createdByMemberId: text("created_by_member_id").references(
      () => member.id,
      { onDelete: "set null" },
    ),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    expiresAt: timestamp("expires_at"),
  },
  (table) => [
    check(
      "access_exception_single_subject_check",
      sql`num_nonnulls(${table.externalAccountId}, ${table.memberId}, ${table.granteeTargetId}) = 1`,
    ),
    // One „Zostaw" per group and target; other rows have no grantee.
    uniqueIndex("access_exception_grantee_keep_unique")
      .on(
        table.provider,
        table.granteeTargetId,
        table.targetKind,
        table.targetId,
      )
      .where(sql`${table.kind} = 'keep'`),
  ],
);

export const accessScan = pgTable(
  "access_scan",
  {
    id: id(),
    provider: accessProviderEnum("provider").notNull(),
    kind: accessScanKindEnum("kind").notNull(),
    memberId: text("member_id").references(() => member.id, {
      onDelete: "set null",
    }),
    status: accessScanStatusEnum("status").notNull().default("running"),
    startedAt: timestamp("started_at").defaultNow().notNull(),
    finishedAt: timestamp("finished_at"),
    error: text("error"),
    stats: jsonb("stats").$type<Record<string, number>>(),
    triggeredByMemberId: text("triggered_by_member_id").references(
      () => member.id,
      { onDelete: "set null" },
    ),
  },
  (table) => [
    index("access_scan_provider_kind_finished_idx").on(
      table.provider,
      table.kind,
      table.finishedAt.desc(),
    ),
  ],
);

/** An approved set of operations for one platform, executed by the executor/worker. */
export const accessOperationBatch = pgTable("access_operation_batch", {
  id: id(),
  provider: accessProviderEnum("provider").notNull(),
  // What produced the batch, e.g. 'member.update' or 'access.correction'.
  origin: text("origin").notNull(),
  // Names and accounts of the affected members, so the batch stays
  // readable (and retryable) after a member row is deleted.
  subjectSnapshot: jsonb("subject_snapshot")
    .$type<AccessSubjectSnapshot>()
    .notNull()
    .default({}),
  status: accessBatchStatusEnum("status").notNull().default("pending"),
  createdByMemberId: text("created_by_member_id").references(() => member.id, {
    onDelete: "set null",
  }),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const accessOperation = pgTable(
  "access_operation",
  {
    id: id(),
    batchId: text("batch_id")
      .notNull()
      .references(() => accessOperationBatch.id, { onDelete: "cascade" }),
    // Execution order within the batch.
    position: integer("position").notNull(),
    provider: accessProviderEnum("provider").notNull(),
    kind: accessOperationKindEnum("kind").notNull(),
    targetKind: accessTargetKindEnum("target_kind").notNull(),
    targetId: text("target_id").notNull(),
    externalAccountId: text("external_account_id").references(
      () => externalAccount.id,
      { onDelete: "set null" },
    ),
    memberId: text("member_id").references(() => member.id, {
      onDelete: "set null",
    }),
    accountSnapshot: jsonb("account_snapshot").$type<AccountSnapshot>(),
    accessLevel: text("access_level"),
    // 'board' or 'project:<id>' — who may approve the operation.
    requires: text("requires").notNull(),
    // Everything else needed to replay the operation (reasons, previous
    // level, grantee target).
    payload: jsonb("payload").$type<OperationPayload>().notNull(),
    status: accessOperationStatusEnum("status").notNull().default("pending"),
    attempts: integer("attempts").notNull().default(0),
    lastError: text("last_error"),
    nextAttemptAt: timestamp("next_attempt_at"),
    result: jsonb("result").$type<Record<string, unknown>>(),
    executedAt: timestamp("executed_at"),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (table) => [
    index("access_operation_status_next_attempt_idx").on(
      table.status,
      table.nextAttemptAt,
    ),
    index("access_operation_batch_idx").on(table.batchId),
  ],
);

/** Audit log of everything done to platform access. */
export const accessEvent = pgTable(
  "access_event",
  {
    id: id(),
    provider: accessProviderEnum("provider").notNull(),
    // Operation kind ('invite', 'add', …) or account action ('link', 'ignore', …).
    action: text("action").notNull(),
    targetKind: accessTargetKindEnum("target_kind"),
    targetId: text("target_id"),
    externalAccountId: text("external_account_id").references(
      () => externalAccount.id,
      { onDelete: "set null" },
    ),
    memberId: text("member_id").references(() => member.id, {
      onDelete: "set null",
    }),
    operationId: text("operation_id").references(() => accessOperation.id, {
      onDelete: "set null",
    }),
    subjectSnapshot: jsonb("subject_snapshot")
      .$type<AccessEventSubject>()
      .notNull(),
    result: accessEventResultEnum("result").notNull(),
    detail: text("detail"),
    triggeredByMemberId: text("triggered_by_member_id").references(
      () => member.id,
      { onDelete: "set null" },
    ),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (table) => [
    index("access_event_provider_created_idx").on(
      table.provider,
      table.createdAt.desc(),
    ),
    index("access_event_member_idx").on(table.memberId),
    index("access_event_operation_idx").on(table.operationId),
  ],
);

/**
 * A member's own request to swap their linked account for another one they
 * proved to own (OAuth). Waits for the board; nothing changes until approved.
 */
export const accessLinkRequest = pgTable(
  "access_link_request",
  {
    id: id(),
    memberId: text("member_id")
      .notNull()
      .references(() => member.id, { onDelete: "cascade" }),
    provider: accessProviderEnum("provider").notNull(),
    externalId: text("external_id").notNull(),
    handle: text("handle"),
    displayName: text("display_name"),
    avatarUrl: text("avatar_url"),
    status: accessLinkRequestStatusEnum("status").notNull().default("pending"),
    decidedByMemberId: text("decided_by_member_id").references(
      () => member.id,
      { onDelete: "set null" },
    ),
    decidedAt: timestamp("decided_at"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (table) => [
    // One open request per member and platform; a new one replaces it.
    uniqueIndex("access_link_request_pending_unique")
      .on(table.memberId, table.provider)
      .where(sql`${table.status} = 'pending'`),
  ],
);
