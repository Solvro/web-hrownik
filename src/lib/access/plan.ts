import { createHash } from "node:crypto";

import { ACCESS_LEVELS, compareText, isRootTarget, targetKey } from "./catalog";
import type { ProviderCapabilities } from "./providers/types";
import type {
  AccessExceptionKind,
  AccessExceptionState,
  AccessProviderKey,
  AccountSnapshot,
  AccountState,
  DiscrepancyKind,
  ExpectedGrant,
  MembershipFact,
  PlannedOperation,
  Precondition,
  Requirement,
  TargetRef,
  TargetState,
} from "./types";

/** What the planner needs to know about a platform. */
export interface PlanProvider {
  key: AccessProviderKey;
  /** The guild/org, when configured. */
  rootTarget: TargetRef | null;
  capabilities: ProviderCapabilities;
}

/** Snapshot of one platform's state, shared by every planning scope. */
export interface PlanContext {
  provider: PlanProvider;
  accounts: readonly AccountState[];
  memberships: readonly MembershipFact[];
  exceptions: readonly AccessExceptionState[];
  targets: readonly TargetState[];
  /** Targets referenced by at least one rule; nothing else is corrected. */
  managedTargetKeys: ReadonlySet<string>;
  /** Target key → project whose leaders may approve its changes. */
  delegations: ReadonlyMap<string, string>;
  now: Date;
}

export interface PlanInput extends PlanContext {
  /**
   * `delta` — only what changed between `before` and `after` (preview of a
   * mutation); `full` — everything where `after` differs from the actual
   * state (correcting discrepancies).
   */
  scope: "delta" | "full";
  memberIds: readonly string[];
  before: readonly ExpectedGrant[];
  after: readonly ExpectedGrant[];
  /** Account links before the mutation (delta); defaults to `accounts`. */
  accountsBefore?: readonly AccountState[];
}

/** One (member, account, target) comparison that needs attention. */
export interface Finding {
  kind: Exclude<
    DiscrepancyKind,
    "unknown_account" | "repo_permission_mismatch" | "direct_repo_access"
  >;
  memberId: string;
  account: AccountState | null;
  target: TargetRef;
  expected: ExpectedGrant | null;
  actual: MembershipFact | null;
  /** The fix a full plan applies. */
  operation: PlannedOperation | null;
  /** Other fixes offered to the user but never planned on their own (e.g. cancelling a pending invitation). */
  alternatives: PlannedOperation[];
}

const REMOVAL_KINDS = new Set(["remove_from_platform", "cancel_invite"]);

export function toAccountSnapshot(account: AccountState): AccountSnapshot {
  return {
    accountId: account.id,
    externalId: account.externalId,
    handle: account.handle,
    displayName: account.displayName,
  };
}

/** Operations that can run now; the rest stay visible as discrepancies. */
export function isExecutable(operation: PlannedOperation): boolean {
  return (
    operation.precondition === null || operation.precondition === "sends_invite"
  );
}

function hasException(
  context: PlanContext,
  kind: AccessExceptionKind,
  memberId: string | null,
  account: AccountState | null,
  target: TargetRef,
): boolean {
  const key = targetKey(target);
  return context.exceptions.some(
    (exception) =>
      exception.kind === kind &&
      exception.provider === target.provider &&
      (exception.expiresAt === null || exception.expiresAt > context.now) &&
      ((exception.memberId !== null && exception.memberId === memberId) ||
        (exception.accountId !== null &&
          exception.accountId === account?.id)) &&
      (isRootTarget(exception.target) || targetKey(exception.target) === key),
  );
}

/** Shared drive managers are protected like owners, on that drive only. */
function isDriveManager(
  context: PlanContext,
  account: AccountState,
  target: TargetRef,
): boolean {
  return (
    target.kind === "drive" &&
    context.memberships.some(
      (fact) =>
        fact.accountId === account.id &&
        fact.level === "organizer" &&
        targetKey(fact.target) === targetKey(target),
    )
  );
}

/**
 * Never suggested for removal: bots, platform owners, drive managers and
 * `keep` exceptions.
 */
export function isProtected(
  context: PlanContext,
  memberId: string | null,
  account: AccountState,
  target: TargetRef,
): boolean {
  return (
    account.isBot ||
    account.isOwner ||
    isDriveManager(context, account, target) ||
    hasException(context, "keep", memberId, account, target)
  );
}

/** Lowering (or clearing) a level, which protected accounts are exempt from. */
function isDemotion(
  target: TargetRef,
  from: string | null,
  to: string | null,
): boolean {
  const levels = ACCESS_LEVELS[target.kind] ?? [];
  return to === null || levels.indexOf(to) < levels.indexOf(from ?? "");
}

function isExpired(fact: MembershipFact, now: Date): boolean {
  return fact.expiresAt !== null && fact.expiresAt <= now;
}

/**
 * Who may approve the operation: guild/org membership is always the
 * board's; other targets follow their delegation. Target-to-target grants
 * (e.g. a GitHub team's repo permission) follow the grantee's delegation.
 */
export function requirementFor(
  context: Pick<PlanContext, "delegations">,
  operation: Omit<PlannedOperation, "requires">,
): Requirement {
  if (
    isRootTarget(operation.target) ||
    operation.kind === "invite" ||
    operation.kind === "cancel_invite" ||
    operation.kind === "remove_from_platform" ||
    operation.precondition === "sends_invite" ||
    // Making someone a drive manager is never left to project leaders.
    operation.level === "organizer"
  ) {
    return "board";
  }
  const projectId =
    (operation.grantee === null
      ? undefined
      : context.delegations.get(targetKey(operation.grantee))) ??
    context.delegations.get(targetKey(operation.target));
  return projectId === undefined ? "board" : `project:${projectId}`;
}

export type OperationDraft = Omit<
  PlannedOperation,
  "provider" | "requires" | "grantee" | "previousLevel"
> &
  Partial<Pick<PlannedOperation, "grantee" | "previousLevel">>;

/** Completes an operation, computing who may approve it. */
export function buildOperation(
  context: Pick<PlanContext, "provider" | "delegations">,
  operation: OperationDraft,
): PlannedOperation {
  const complete = {
    provider: context.provider.key,
    grantee: null,
    previousLevel: null,
    ...operation,
  };
  return { ...complete, requires: requirementFor(context, complete) };
}

function removalReasons(previous: ExpectedGrant | undefined): string[] {
  if (previous === undefined || previous.reasons.length === 0) {
    return ["Żadna reguła nie przyznaje tego dostępu."];
  }
  return previous.reasons.map(({ label }) => `Już nie obowiązuje: ${label}`);
}

interface MemberAssessment {
  memberId: string;
  account: AccountState | null;
  expected: ReadonlyMap<string, ExpectedGrant>;
  previous: ReadonlyMap<string, ExpectedGrant>;
  /** Target keys to compare; `null` means every expected and held target. */
  keys: ReadonlySet<string> | null;
  /**
   * The account loses everything (old account after a swap or deletion):
   * its guild/org membership goes even when no rule targets the guild/org.
   */
  leavesPlatform?: boolean;
}

function membershipsByAccount(context: PlanContext) {
  const byAccount = new Map<string, Map<string, MembershipFact>>();
  for (const fact of context.memberships) {
    const facts =
      byAccount.get(fact.accountId) ?? new Map<string, MembershipFact>();
    facts.set(targetKey(fact.target), fact);
    byAccount.set(fact.accountId, facts);
  }
  return byAccount;
}

function assessMember(
  context: PlanContext,
  actualByAccount: ReadonlyMap<string, ReadonlyMap<string, MembershipFact>>,
  targetsByKey: ReadonlyMap<string, TargetState>,
  assessment: MemberAssessment,
): Finding[] {
  const { memberId, account, expected } = assessment;
  const rootTarget = context.provider.rootTarget;
  const rootKey = rootTarget === null ? null : targetKey(rootTarget);
  const isManaged = (key: string) =>
    context.managedTargetKeys.has(key) ||
    (assessment.leavesPlatform === true && key === rootKey);
  const actual: ReadonlyMap<string, MembershipFact> =
    account === null
      ? new Map()
      : (actualByAccount.get(account.id) ?? new Map());
  const keys =
    assessment.keys ?? new Set([...expected.keys(), ...actual.keys()]);
  const rootFact = rootKey === null ? undefined : actual.get(rootKey);
  const snapshot = account === null ? null : toAccountSnapshot(account);

  const targetPrecondition = (target: TargetRef): Precondition | null => {
    const state = targetsByKey.get(targetKey(target));
    if (state?.deletedAt != null) {
      return "target_missing";
    }
    // Never seen by a scan: it may not exist, and whether the bot can
    // manage it is unknown.
    if (state?.seenAt == null || !state.manageable) {
      return "not_manageable";
    }
    return null;
  };
  // Roles/teams of an account that isn't in the guild/org yet.
  const membershipPrecondition = (): Precondition | null => {
    if (rootKey === null || rootFact?.state === "member") {
      return null;
    }
    if (context.provider.capabilities.addRequiresMembership) {
      return "awaiting_membership";
    }
    // Only people a rule expects in the org may be invited to it. In a managed
    // org `gateByRoot` already dropped the grants of everyone else, so a grant
    // without the org's means no rule covers membership at all.
    return expected.has(rootKey) ? "sends_invite" : "no_org_rule";
  };

  const findings: Finding[] = [];
  const sortedKeys = [...keys].toSorted(compareText);
  for (const key of sortedKeys) {
    if (!isManaged(key)) {
      continue;
    }
    const grant = expected.get(key);
    const fact = actual.get(key);
    const target = grant?.target ?? fact?.target;
    if (target === undefined) {
      continue;
    }
    const root = isRootTarget(target);
    const base = {
      memberId,
      account,
      target,
      expected: grant ?? null,
      actual: fact ?? null,
      alternatives: [],
    };

    if (grant !== undefined) {
      if (hasException(context, "skip", memberId, account, target)) {
        continue;
      }
      const reasons = grant.reasons.map(({ label }) => label);

      if (account === null) {
        const canInviteAnonymously =
          root && context.provider.capabilities.inviteWithoutAccount;
        findings.push({
          ...base,
          kind: "missing_identity",
          operation: buildOperation(context, {
            kind: root ? "invite" : "add",
            target,
            account: null,
            memberId,
            level: grant.level,
            precondition: canInviteAnonymously ? null : "missing_identity",
            reasons,
          }),
        });
        continue;
      }

      if (fact === undefined) {
        findings.push({
          ...base,
          kind: "missing_access",
          operation: buildOperation(context, {
            kind: root ? "invite" : "add",
            target,
            account: snapshot,
            memberId,
            level: grant.level,
            precondition: root
              ? null
              : (targetPrecondition(target) ?? membershipPrecondition()),
            reasons,
          }),
        });
        continue;
      }

      const resend = () =>
        buildOperation(context, {
          kind: root ? "invite" : "add",
          target,
          account: snapshot,
          memberId,
          level: grant.level,
          precondition: root ? null : targetPrecondition(target),
          reasons,
        });
      const cancel = () =>
        buildOperation(context, {
          kind: root ? "cancel_invite" : "remove",
          target,
          account: snapshot,
          memberId,
          level: null,
          precondition: root ? null : targetPrecondition(target),
          reasons: ["Anulowanie oczekującego zaproszenia."],
        });
      if (fact.state === "invited" && !isExpired(fact, context.now)) {
        findings.push({
          ...base,
          kind: "pending_invite",
          operation: null,
          alternatives: [resend(), cancel()],
        });
        continue;
      }
      if (fact.state === "invited" || fact.state === "invite_failed") {
        findings.push({
          ...base,
          kind: "invite_failed",
          operation: resend(),
          // An expired invitation still exists and can be withdrawn; a
          // failed one is gone already.
          alternatives: fact.state === "invited" ? [cancel()] : [],
        });
        continue;
      }

      if (
        !root &&
        ACCESS_LEVELS[target.kind] !== undefined &&
        fact.level !== grant.level &&
        !(
          isDemotion(target, fact.level, grant.level) &&
          isProtected(context, memberId, account, target)
        )
      ) {
        findings.push({
          ...base,
          kind: "level_mismatch",
          operation: buildOperation(context, {
            kind: "set_level",
            target,
            account: snapshot,
            memberId,
            level: grant.level,
            previousLevel: fact.level,
            precondition: targetPrecondition(target),
            reasons,
          }),
        });
      }
      continue;
    }

    if (
      fact === undefined ||
      account === null ||
      fact.state === "invite_failed" ||
      isProtected(context, memberId, account, target)
    ) {
      continue;
    }
    const reasons = removalReasons(assessment.previous.get(key));
    let kind: PlannedOperation["kind"] = "remove";
    if (root) {
      kind =
        fact.state === "invited" ? "cancel_invite" : "remove_from_platform";
    }
    findings.push({
      ...base,
      kind: "extra_access",
      operation: buildOperation(context, {
        kind,
        target,
        account: snapshot,
        memberId,
        level: null,
        previousLevel: fact.level,
        precondition: root ? null : targetPrecondition(target),
        reasons,
      }),
    });
  }

  // Leaving the guild/org takes every role/team with it.
  const leavesPlatform = findings.some(
    ({ operation }) => operation !== null && REMOVAL_KINDS.has(operation.kind),
  );
  if (!leavesPlatform) {
    return findings;
  }
  return findings.filter(
    ({ operation, target }) =>
      isRootTarget(target) ||
      operation === null ||
      (operation.kind !== "remove" && operation.kind !== "set_level"),
  );
}

function grantsByMember(grants: readonly ExpectedGrant[]) {
  const byMember = new Map<string, Map<string, ExpectedGrant>>();
  for (const grant of grants) {
    const memberGrants =
      byMember.get(grant.memberId) ?? new Map<string, ExpectedGrant>();
    memberGrants.set(targetKey(grant.target), grant);
    byMember.set(grant.memberId, memberGrants);
  }
  return byMember;
}

function linkedAccount(
  accounts: readonly AccountState[],
  provider: AccessProviderKey,
  memberId: string,
): AccountState | null {
  return (
    accounts.find(
      (account) =>
        account.provider === provider &&
        account.memberId === memberId &&
        account.disposition === "linked",
    ) ?? null
  );
}

/**
 * Roles/teams only exist inside the guild/org: when the member isn't
 * expected there (e.g. inactive but still in a section), they don't count.
 */
function gateByRoot(
  context: PlanContext,
  grants: ReadonlyMap<string, ExpectedGrant>,
): ReadonlyMap<string, ExpectedGrant> {
  const rootTarget = context.provider.rootTarget;
  if (rootTarget === null) {
    return grants;
  }
  const rootKey = targetKey(rootTarget);
  return context.managedTargetKeys.has(rootKey) && !grants.has(rootKey)
    ? new Map()
    : grants;
}

function changedKeys(
  before: ReadonlyMap<string, ExpectedGrant>,
  after: ReadonlyMap<string, ExpectedGrant>,
): Set<string> {
  const keys = new Set<string>();
  for (const key of new Set([...before.keys(), ...after.keys()])) {
    const a = before.get(key);
    const b = after.get(key);
    if (a === undefined || a.level !== b?.level) {
      keys.add(key);
    }
  }
  return keys;
}

/** Every (member, target) comparison of the plan, with its suggested operation. */
export function computeFindings(input: PlanInput): Finding[] {
  const provider = input.provider.key;
  const before = grantsByMember(
    input.before.filter((grant) => grant.target.provider === provider),
  );
  const after = grantsByMember(
    input.after.filter((grant) => grant.target.provider === provider),
  );
  const actualByAccount = membershipsByAccount(input);
  const targetsByKey = new Map(
    input.targets.map((state) => [targetKey(state.target), state]),
  );
  const empty = new Map<string, ExpectedGrant>();

  const findings: Finding[] = [];
  const assess = (assessment: MemberAssessment) =>
    findings.push(
      ...assessMember(input, actualByAccount, targetsByKey, assessment),
    );

  for (const memberId of new Set(input.memberIds)) {
    const expected = gateByRoot(input, after.get(memberId) ?? empty);
    const previous = gateByRoot(input, before.get(memberId) ?? empty);
    const account = linkedAccount(input.accounts, provider, memberId);

    if (input.scope === "full") {
      assess({ memberId, account, expected, previous, keys: null });
      continue;
    }

    const previousAccount = linkedAccount(
      input.accountsBefore ?? input.accounts,
      provider,
      memberId,
    );
    if (previousAccount?.id === account?.id) {
      assess({
        memberId,
        account,
        expected,
        previous,
        keys: changedKeys(previous, expected),
      });
      continue;
    }
    // The member's account changed (or was unlinked by deleting the member):
    // the old account loses what it held, the new one is compared in full.
    if (previousAccount !== null) {
      assess({
        memberId,
        account: previousAccount,
        expected: empty,
        previous,
        keys: null,
        leavesPlatform: true,
      });
    }
    assess({ memberId, account, expected, previous, keys: null });
  }
  return findings;
}

function compareOperations(a: PlannedOperation, b: PlannedOperation): number {
  return (
    compareText(a.memberId ?? "~", b.memberId ?? "~") ||
    compareText(a.account?.externalId ?? "", b.account?.externalId ?? "") ||
    Number(isRootTarget(b.target)) - Number(isRootTarget(a.target)) ||
    compareText(targetKey(a.target), targetKey(b.target)) ||
    compareText(a.kind, b.kind)
  );
}

export function sortOperations(
  operations: readonly PlannedOperation[],
): PlannedOperation[] {
  return operations.toSorted(compareOperations);
}

/** Operations bringing the platform in line with the expected state, in execution order. */
export function planOperations(input: PlanInput): PlannedOperation[] {
  return sortOperations(
    computeFindings(input).flatMap(({ operation }) =>
      operation === null ? [] : [operation],
    ),
  );
}

/**
 * Removal of an account no member is linked to: from the guild/org, or from
 * each target it holds on a platform without one (shared drives). Never
 * part of a plan on its own: only offered for `unknown_account`
 * discrepancies.
 */
export function planUnknownAccountRemovals(
  context: PlanContext,
  account: AccountState,
): PlannedOperation[] {
  const rootTarget = context.provider.rootTarget;
  return context.memberships.flatMap((fact) => {
    if (
      fact.accountId !== account.id ||
      fact.state === "invite_failed" ||
      (rootTarget !== null &&
        targetKey(fact.target) !== targetKey(rootTarget)) ||
      isProtected(context, null, account, fact.target)
    ) {
      return [];
    }
    let kind: PlannedOperation["kind"] = "remove";
    if (rootTarget !== null) {
      kind =
        fact.state === "invited" ? "cancel_invite" : "remove_from_platform";
    }
    return [
      buildOperation(context, {
        kind,
        target: fact.target,
        account: toAccountSnapshot(account),
        memberId: null,
        level: null,
        precondition: null,
        reasons: ["Konto nie jest powiązane z żadnym członkiem."],
      }),
    ];
  });
}

/**
 * Stable hash of a plan. The commit recomputes the plan and compares it
 * with the fingerprint of the preview the user approved. Members created by
 * the mutation get new ids on every run, so they are hashed by `aliases`
 * (e.g. their position among the created members) instead.
 */
export function fingerprintPlan(
  operations: readonly PlannedOperation[],
  aliases: ReadonlyMap<string, string> = new Map(),
) {
  const canonical = operations.map((operation) => [
    operation.kind,
    targetKey(operation.target),
    // External id, not the row id: an account created by the mutation (a
    // link to a new account) gets a new row id on every run.
    operation.account?.externalId ?? null,
    operation.memberId === null
      ? null
      : (aliases.get(operation.memberId) ?? operation.memberId),
    operation.level,
    operation.previousLevel,
    operation.grantee === null ? null : targetKey(operation.grantee),
    operation.precondition,
    operation.requires,
  ]);
  // Sorted after aliasing, so created members' random ids can't reorder it.
  const rows = canonical
    .map((row) => JSON.stringify(row))
    .toSorted(compareText);
  return createHash("sha256").update(JSON.stringify(rows)).digest("hex");
}
