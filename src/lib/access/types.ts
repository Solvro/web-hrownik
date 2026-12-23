import type {
  accessExceptionKindEnum,
  accessOperationKindEnum,
  accessOperationStatusEnum,
  accessProviderEnum,
  accessSubjectTypeEnum,
  accessTargetKindEnum,
  externalAccountDispositionEnum,
  externalMembershipStateEnum,
} from "@/db/schema/enums";
import type { MemberStatus } from "@/lib/schemas/members";

export type AccessProviderKey = (typeof accessProviderEnum.enumValues)[number];
export type AccessSubjectType =
  (typeof accessSubjectTypeEnum.enumValues)[number];
export type AccessTargetKind = (typeof accessTargetKindEnum.enumValues)[number];
export type MembershipState =
  (typeof externalMembershipStateEnum.enumValues)[number];
export type AccountDisposition =
  (typeof externalAccountDispositionEnum.enumValues)[number];
export type AccessExceptionKind =
  (typeof accessExceptionKindEnum.enumValues)[number];
export type OperationKind = (typeof accessOperationKindEnum.enumValues)[number];
export type OperationStatus =
  (typeof accessOperationStatusEnum.enumValues)[number];

/** A platform target (guild, role, org, team, repo, drive) by its platform id. */
export interface TargetRef {
  provider: AccessProviderKey;
  kind: AccessTargetKind;
  id: string;
}

/** Why a member is expected to hold a target, e.g. „sekcja Backend". */
export interface AccessReason {
  subjectType: AccessSubjectType;
  subjectId: string | null;
  label: string;
}

export interface AccessRuleInput {
  id: string;
  provider: AccessProviderKey;
  subjectType: AccessSubjectType;
  subjectId: string | null;
  statuses: MemberStatus[] | null;
  target: TargetRef;
  targetLabel: string | null;
  level: string | null;
}

export interface NamedRef {
  id: string;
  name: string;
}

/** Everything about a member that rules can match on, at one point in time. */
export interface MemberFacts {
  memberId: string;
  fullName: string;
  status: MemberStatus;
  /** Sections with an active section-scoped role assignment. */
  sections: NamedRef[];
  /** Roles held right now (board roles only within the active term). */
  roles: NamedRef[];
  /** Active team memberships in projects that aren't completed. */
  teams: (NamedRef & { projectId: string; projectName: string })[];
  /** Projects of those teams plus active project-scoped role assignments. */
  projects: NamedRef[];
  /**
   * Projects the member leads, one entry per role that grants
   * `project_team:lead` (in a team or project-wide); `via` names that role.
   */
  leads: (NamedRef & { via: string })[];
}

export interface ExpectedGrant {
  memberId: string;
  target: TargetRef;
  level: string | null;
  reasons: AccessReason[];
}

export interface AccountState {
  /** external_account.id */
  id: string;
  provider: AccessProviderKey;
  externalId: string;
  handle: string | null;
  displayName: string | null;
  memberId: string | null;
  disposition: AccountDisposition;
  isBot: boolean;
  isOwner: boolean;
}

export interface MembershipFact {
  accountId: string;
  target: TargetRef;
  state: MembershipState;
  level: string | null;
  externalRef: string | null;
  expiresAt: Date | null;
  detail: string | null;
}

export interface AccessExceptionState {
  id: string;
  provider: AccessProviderKey;
  kind: AccessExceptionKind;
  memberId: string | null;
  accountId: string | null;
  target: TargetRef;
  reason: string;
  expiresAt: Date | null;
}

export interface TargetState {
  /** access_target.id */
  id: string;
  target: TargetRef;
  label: string;
  parentExternalId: string | null;
  metadata: Record<string, unknown>;
  manageable: boolean;
  delegationDisabled: boolean;
  deletedAt: Date | null;
  /** Null until a scan has seen the target (e.g. created with a rule). */
  seenAt: Date | null;
}

/** Identifies an account in operations and audit even after it is deleted. */
export interface AccountSnapshot {
  accountId: string | null;
  externalId: string;
  handle: string | null;
  displayName: string | null;
}

/**
 * Why an operation can't simply run:
 * - `missing_identity` — the member has no linked account,
 * - `awaiting_membership` — the account must join the guild/org first,
 * - `sends_invite` — runs, but also invites the account to the org
 *   (GitHub team membership of a non-member),
 * - `not_expected_in_org` — it would invite someone no rule expects in the org,
 * - `target_missing` — the target disappeared from the platform,
 * - `not_manageable` — the bot/app can't change the target.
 */
export type Precondition =
  | "missing_identity"
  | "awaiting_membership"
  | "sends_invite"
  | "not_expected_in_org"
  | "target_missing"
  | "not_manageable";

/** Who may approve an operation: the board, or leaders of one project. */
export type Requirement = "board" | `project:${string}`;

export interface PlannedOperation {
  provider: AccessProviderKey;
  kind: OperationKind;
  target: TargetRef;
  account: AccountSnapshot | null;
  memberId: string | null;
  level: string | null;
  previousLevel: string | null;
  /** For target-to-target grants, e.g. the GitHub team getting repo access. */
  grantee: TargetRef | null;
  precondition: Precondition | null;
  requires: Requirement;
  /** Human-readable justification (expected reasons, or why access goes). */
  reasons: string[];
}

/** The parts of an operation persisted only as JSON. */
export interface OperationPayload {
  previousLevel: string | null;
  grantee: TargetRef | null;
  precondition: Precondition | null;
  reasons: string[];
  /** Kept for the history after the member is deleted. */
  memberName: string | null;
  /** Produces an invite link, so it must not run in the background. */
  interactive: boolean;
}

/** Who an audit entry is about, readable after the member is deleted. */
export interface AccessEventSubject {
  memberName: string | null;
  account: AccountSnapshot | null;
}

export type AccessSubjectSnapshot = Record<
  string,
  { fullName: string; accounts: AccountSnapshot[] }
>;

/**
 * Provider-supplied hint for matching an account to a member. An
 * authoritative hint that matches exactly one member links automatically
 * (e.g. a GitHub id resolved from that member's unique login).
 */
export interface MatchHint {
  field: "githubUsername" | "discordHandle" | "email" | "fullName";
  value: string;
  authoritative: boolean;
}

export type DiscrepancyKind =
  | "missing_access"
  | "extra_access"
  | "level_mismatch"
  | "missing_identity"
  | "pending_invite"
  | "invite_failed"
  | "unknown_account"
  // Provider-specific kinds (GitHub, Faza 6).
  | "repo_permission_mismatch"
  | "direct_repo_access";

export interface MatchCandidate {
  memberId: string;
  fullName: string;
  field: MatchHint["field"];
}

export interface Discrepancy {
  /** Stable across recomputations, for selection in the UI. */
  key: string;
  kind: DiscrepancyKind;
  provider: AccessProviderKey;
  memberId: string | null;
  account: AccountSnapshot | null;
  target: TargetRef | null;
  expected: { level: string | null; reasons: AccessReason[] } | null;
  actual: {
    state: MembershipState;
    level: string | null;
    expiresAt: Date | null;
    detail: string | null;
  } | null;
  /** Suggested operations; empty when the fix is outside the platform. */
  operations: PlannedOperation[];
  /** Set when the target is delegated to a project's leaders. */
  delegatedProjectId: string | null;
  /** Match proposals for `unknown_account`. */
  candidates: MatchCandidate[];
  /** Provider-specific payload, e.g. expected vs actual repo permission. */
  details: Record<string, unknown> | null;
}
