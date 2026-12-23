import type { DatabaseExecutor, Transaction } from "@/db";
import type { MemberStatus } from "@/lib/schemas/members";

import type {
  AccessExceptionState,
  AccessProviderKey,
  AccessRuleInput,
  AccessSubjectType,
  AccessTargetKind,
  AccountState,
  Discrepancy,
  MatchHint,
  MembershipFact,
  MembershipState,
  PlannedOperation,
  TargetRef,
  TargetState,
} from "../types";

/** Platform traits the planner has to respect. */
export interface ProviderCapabilities {
  /**
   * The platform can invite someone without knowing their account (Discord:
   * a single-use invite link handed to the member).
   */
  inviteWithoutAccount: boolean;
  /**
   * Roles/teams can only be granted to accounts already in the guild/org
   * (Discord). Otherwise granting them also invites (GitHub teams).
   */
  addRequiresMembership: boolean;
  /**
   * Scans see pending invitations (GitHub). When they don't (Discord invite
   * links), invitations recorded by operations are kept in the snapshot
   * until the scan sees the account join or the invitation expires.
   */
  scanObservesInvites: boolean;
  /**
   * An invite creates a link someone has to hand over (Discord). Such
   * operations only run while the operator waits for the result, never in
   * the background worker.
   */
  inviteProducesLink: boolean;
}

export interface ProviderHealthCheck {
  key: string;
  /** Polish, e.g. „Odczyt członków serwera". */
  label: string;
  ok: boolean;
  detail?: string;
}

export interface ProviderHealth {
  status: "ok" | "degraded" | "error" | "unconfigured";
  /** Separate capabilities (scan, invites, roles, removals, …). */
  checks: ProviderHealthCheck[];
  warnings: string[];
}

export interface ScannedTarget {
  kind: AccessTargetKind;
  externalId: string;
  label: string;
  parentExternalId: string | null;
  metadata: Record<string, unknown>;
  manageable: boolean;
}

export interface ScannedAccount {
  externalId: string;
  handle: string | null;
  displayName: string | null;
  avatarUrl: string | null;
  isBot: boolean;
  /** Guild owner / org owner — never suggested for removal. */
  isOwner: boolean;
  matchHints: MatchHint[];
  metadata: Record<string, unknown>;
}

export interface ScannedMembership {
  accountExternalId: string;
  targetKind: AccessTargetKind;
  targetId: string;
  state: MembershipState;
  level: string | null;
  externalRef: string | null;
  expiresAt: Date | null;
  detail: string | null;
}

/**
 * A complete snapshot. The scan runner (not the provider) writes it to the
 * database, in one transaction, replacing the previous one.
 */
export interface ScanResult {
  accounts: ScannedAccount[];
  memberships: ScannedMembership[];
  /** Every target of the kinds the provider scans; others are left alone. */
  targets: ScannedTarget[];
  /**
   * Kinds the scan covered completely; unseen targets of these kinds are
   * soft-deleted by a full scan. Defaults to the kinds present in
   * `targets`, which can't express "this kind is now empty".
   */
  scannedTargetKinds?: AccessTargetKind[];
  stats: Record<string, number>;
  /** Provider-specific data, stored by `AccessProvider.persistScan`. */
  extra?: unknown;
}

export type ScanScope =
  | { kind: "full" }
  /** Refresh only these accounts (after operations, „Odśwież"). */
  | { kind: "accounts"; externalIds: string[] };

/** A persisted operation handed to the provider for execution. */
export interface ExecutableOperation extends PlannedOperation {
  /** access_operation.id — usable as an idempotency key. */
  id: string;
  attempt: number;
  /**
   * What the snapshot says the account holds on the target right now, e.g.
   * the GitHub invitation id (`externalRef`) needed to cancel it.
   */
  actual: MembershipFact | null;
}

export interface ExecutionContext {
  triggeredByMemberId: string | null;
}

/** Overrides of the membership the executor records after a success. */
export interface MembershipUpdate {
  state?: MembershipState;
  level?: string | null;
  externalRef?: string | null;
  expiresAt?: Date | null;
}

export type OperationResult =
  | {
      status: "succeeded";
      detail?: string;
      /** Defaults: invite → invited, add/set_level → member at `level`. */
      membership?: MembershipUpdate;
      /**
       * Side effects on other targets of the same account, e.g. the pending
       * org invitation a GitHub team grant creates. `null` = removed.
       */
      memberships?: { target: TargetRef; update: MembershipUpdate | null }[];
      /**
       * Single-use invite link (Discord). Returned to the operator once and
       * never stored or written to the audit log.
       */
      inviteUrl?: string;
    }
  | {
      status: "failed";
      error: string;
      retryable: boolean;
      /** E.g. from `retry_after` / `x-ratelimit-reset`. */
      retryAfterMs?: number;
      /**
       * What the failure revealed about the account, e.g. that it already
       * left the Discord server. `null` = removed.
       */
      memberships?: { target: TargetRef; update: MembershipUpdate | null }[];
    };

/** A rule the provider suggests („Dodaj domyślne reguły"), never inserted blindly. */
export interface DefaultAccessRule {
  subjectType: AccessSubjectType;
  subjectId: string | null;
  statuses: MemberStatus[] | null;
  target: TargetRef;
  targetLabel: string;
  level: string | null;
}

/** Database state handed to providers computing their own discrepancy kinds. */
export interface ProviderDiscrepancyContext {
  rules: readonly AccessRuleInput[];
  targets: readonly TargetState[];
  accounts: readonly AccountState[];
  memberships: readonly MembershipFact[];
  exceptions: readonly AccessExceptionState[];
  now: Date;
}

/**
 * One platform (Discord, GitHub, Google Drive). Providers only talk to the
 * platform; planning, persistence and authorization live in the engine.
 */
export interface AccessProvider {
  key: AccessProviderKey;
  label: string;
  capabilities: ProviderCapabilities;
  isConfigured: () => boolean;
  /** The guild/org from configuration, or null when not configured. */
  getRootTarget: () => TargetRef | null;
  getHealth: () => Promise<ProviderHealth>;
  /** Live list for pickers. */
  listTargets: (kind: AccessTargetKind) => Promise<ScannedTarget[]>;
  scan: (scope: ScanScope) => Promise<ScanResult>;
  /**
   * Must be idempotent (already a member / already invited = success) and
   * handle rate limits: wait inline for short delays, otherwise return a
   * retryable failure with `retryAfterMs`.
   */
  execute: (
    operation: ExecutableOperation,
    context: ExecutionContext,
  ) => Promise<OperationResult>;
  /**
   * Optional live check before executing: `applied` short-circuits the
   * operation as already done.
   */
  readLiveState?: (
    operation: ExecutableOperation,
  ) => Promise<"applied" | "not_applied" | "unknown">;
  /** May consult the stored target catalogue (e.g. GitHub's „KN Solvro" team). */
  defaultRules: () => DefaultAccessRule[] | Promise<DefaultAccessRule[]>;
  /**
   * Whether holding the target grants administrative powers (e.g. a Discord
   * role with Manage Roles), which rules out delegating it to a project.
   */
  targetHasElevatedPermissions?: (target: TargetState) => boolean;
  /**
   * Links default accounts to members who have none, when the platform's
   * identity follows from member data (a student e-mail). Database only:
   * it runs inside previewed mutations and full scans.
   */
  ensureIdentities?: (
    executor: DatabaseExecutor,
    memberIds: readonly string[] | "all",
  ) => Promise<void>;
  /**
   * Stores `ScanResult.extra` (e.g. GitHub team → repo permissions) inside
   * the transaction that publishes the snapshot.
   */
  persistScan?: (
    tx: Transaction,
    result: ScanResult,
    /** Rows written since then are newer than what the scan read. */
    scanStartedAt: Date,
  ) => Promise<void>;
  /**
   * Whether a retried operation of a kind the core doesn't plan (e.g.
   * `set_target_permission`) is still needed. Defaults to yes.
   */
  isOperationStillNeeded?: (
    operation: PlannedOperation,
    context: ProviderDiscrepancyContext,
  ) => Promise<boolean>;
  /**
   * Operations on targets themselves (e.g. GitHub repo permissions) that
   * the database currently implies. Called inside the transaction of a
   * previewed/committed mutation, before and after it; the core offers
   * those that appear only afterwards.
   */
  listTargetOperations?: (
    executor: DatabaseExecutor,
    targets: readonly TargetState[],
  ) => Promise<PlannedOperation[]>;
  /** Provider-specific discrepancies (e.g. GitHub repo permissions), from the database only. */
  listDiscrepancies?: (
    context: ProviderDiscrepancyContext,
  ) => Promise<Discrepancy[]>;
}
