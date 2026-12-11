import { db } from "@/db";
import type { MemberPermissions } from "@/lib/permissions";
import { can, canManageProject } from "@/lib/permissions";

import { isRootTarget, targetKey } from "./catalog";
import { computeExpectedAccessForMembers } from "./expected";
import { loadMemberFacts } from "./facts";
import type { MatchableMember } from "./match";
import { findMatchCandidates, loadMatchableMembers } from "./match";
import type { Finding, PlanContext } from "./plan";
import {
  computeFindings,
  isProtected,
  planUnknownAccountRemoval,
  requirementFor,
  toAccountSnapshot,
} from "./plan";
import { getAccessProvider, listAccessProviders } from "./providers/registry";
import type { AccessProvider } from "./providers/types";
import { loadPlanContext } from "./state";
import type {
  AccessProviderKey,
  AccessRuleInput,
  AccountState,
  Discrepancy,
  MatchHint,
  MemberFacts,
  TargetRef,
} from "./types";

export interface DiscrepancyInput {
  context: PlanContext;
  rules: readonly AccessRuleInput[];
  facts: readonly MemberFacts[];
  /** Hints of unlinked accounts, by account id. */
  matchHints: ReadonlyMap<string, readonly MatchHint[]>;
  members: readonly MatchableMember[];
  /** Whether unlinked accounts are reported (not when looking at one member). */
  includeUnknownAccounts: boolean;
}

function discrepancyKey(
  kind: Discrepancy["kind"],
  provider: AccessProviderKey,
  memberId: string | null,
  accountId: string | null,
  target: TargetRef | null,
) {
  return [
    kind,
    provider,
    memberId ?? "-",
    accountId ?? "-",
    target === null ? "-" : targetKey(target),
  ].join("|");
}

function fromFinding(context: PlanContext, finding: Finding): Discrepancy {
  return {
    key: discrepancyKey(
      finding.kind,
      context.provider.key,
      finding.memberId,
      finding.account?.id ?? null,
      finding.target,
    ),
    kind: finding.kind,
    provider: context.provider.key,
    memberId: finding.memberId,
    account:
      finding.account === null ? null : toAccountSnapshot(finding.account),
    target: finding.target,
    expected:
      finding.expected === null
        ? null
        : { level: finding.expected.level, reasons: finding.expected.reasons },
    actual:
      finding.actual === null
        ? null
        : {
            state: finding.actual.state,
            level: finding.actual.level,
            expiresAt: finding.actual.expiresAt,
            detail: finding.actual.detail,
          },
    operations:
      finding.operation === null
        ? finding.alternatives
        : [finding.operation, ...finding.alternatives],
    delegatedProjectId:
      context.delegations.get(targetKey(finding.target)) ?? null,
    candidates: [],
    details: null,
  };
}

/**
 * A member without a linked account is one problem, not one per target:
 * the discrepancy carries every operation waiting for the identity.
 */
function groupMissingIdentity(
  context: PlanContext,
  findings: readonly Finding[],
): Discrepancy {
  const [first] = findings;
  const root = findings.find(({ target }) => isRootTarget(target)) ?? first;
  return {
    ...fromFinding(context, root),
    target: context.provider.rootTarget ?? root.target,
    key: discrepancyKey(
      "missing_identity",
      context.provider.key,
      first.memberId,
      null,
      null,
    ),
    operations: findings.flatMap(({ operation }) =>
      operation === null ? [] : [operation],
    ),
    delegatedProjectId: null,
    details: { expectedTargets: findings.map(({ target }) => target) },
  };
}

function isUnknownAccount(
  context: PlanContext,
  account: AccountState,
): boolean {
  if (
    account.memberId !== null ||
    (account.provider !== "discord" && account.disposition === "ignored") ||
    account.isBot
  ) {
    return false;
  }
  const holdsAnything = context.memberships.some(
    (fact) => fact.accountId === account.id && fact.state !== "invite_failed",
  );
  const rootTarget = context.provider.rootTarget;
  return (
    holdsAnything &&
    (rootTarget === null || !isProtected(context, null, account, rootTarget))
  );
}

/** Pure part of {@link getDiscrepancies}: expected vs stored actual state of one platform. */
export function computeDiscrepancies(input: DiscrepancyInput): Discrepancy[] {
  const { context } = input;
  const findings = computeFindings({
    ...context,
    scope: "full",
    memberIds: input.facts.map(({ memberId }) => memberId),
    before: [],
    after: computeExpectedAccessForMembers(input.facts, input.rules),
  });

  const discrepancies: Discrepancy[] = [];
  const missingIdentity = new Map<string, Finding[]>();
  for (const finding of findings) {
    if (finding.kind === "missing_identity") {
      const group = missingIdentity.get(finding.memberId) ?? [];
      group.push(finding);
      missingIdentity.set(finding.memberId, group);
    } else {
      discrepancies.push(fromFinding(context, finding));
    }
  }
  for (const group of missingIdentity.values()) {
    discrepancies.push(groupMissingIdentity(context, group));
  }

  if (input.includeUnknownAccounts) {
    for (const account of context.accounts) {
      if (!isUnknownAccount(context, account)) {
        continue;
      }
      const removal = planUnknownAccountRemoval(context, account);
      const rootFact = context.memberships.find(
        (fact) =>
          fact.accountId === account.id &&
          context.provider.rootTarget !== null &&
          targetKey(fact.target) === targetKey(context.provider.rootTarget),
      );
      discrepancies.push({
        key: discrepancyKey(
          "unknown_account",
          context.provider.key,
          null,
          account.id,
          null,
        ),
        kind: "unknown_account",
        provider: context.provider.key,
        memberId: null,
        account: toAccountSnapshot(account),
        target: context.provider.rootTarget,
        expected: null,
        actual:
          rootFact === undefined
            ? null
            : {
                state: rootFact.state,
                level: rootFact.level,
                expiresAt: rootFact.expiresAt,
                detail: rootFact.detail,
              },
        operations: removal === null ? [] : [removal],
        delegatedProjectId: null,
        candidates: findMatchCandidates(
          input.matchHints.get(account.id) ?? [],
          input.members,
        ),
        details: null,
      });
    }
  }
  return discrepancies;
}

export interface DiscrepancyFilters {
  provider?: AccessProviderKey;
  memberId?: string;
  /** Only targets delegated to this project. */
  projectId?: string;
}

/**
 * Provider-specific discrepancies, with approval requirements recomputed by
 * the core so a provider can't widen who may apply its operations.
 */
export async function loadProviderDiscrepancies(
  provider: AccessProvider,
  context: PlanContext,
  rules: readonly AccessRuleInput[],
): Promise<Discrepancy[]> {
  if (provider.listDiscrepancies === undefined) {
    return [];
  }
  const discrepancies = await provider.listDiscrepancies({
    rules: rules.filter((rule) => rule.provider === provider.key),
    targets: context.targets,
    accounts: context.accounts,
    memberships: context.memberships,
    exceptions: context.exceptions,
    now: context.now,
  });
  return discrepancies.map((discrepancy) => ({
    ...discrepancy,
    operations: discrepancy.operations.map((operation) => ({
      ...operation,
      requires: requirementFor(context, operation),
    })),
  }));
}

/**
 * Folds provider `missing_identity` discrepancies into the generic one of
 * the same member and platform, so a person counts once. Keeps the generic
 * key, operations and target; adds the provider's details, account and
 * candidates.
 */
export function mergeMissingIdentity(
  generic: readonly Discrepancy[],
  provider: readonly Discrepancy[],
): Discrepancy[] {
  const merged = [...generic];
  const extras: Discrepancy[] = [];
  for (const entry of provider) {
    const index =
      entry.kind === "missing_identity" && entry.memberId !== null
        ? merged.findIndex(
            (other) =>
              other.kind === "missing_identity" &&
              other.provider === entry.provider &&
              other.memberId === entry.memberId,
          )
        : -1;
    if (index === -1) {
      extras.push(entry);
      continue;
    }
    const base = merged[index];
    merged[index] = {
      ...base,
      account: base.account ?? entry.account,
      candidates:
        base.candidates.length > 0 ? base.candidates : entry.candidates,
      details: { ...base.details, ...entry.details },
    };
  }
  return [...merged, ...extras];
}

/**
 * Discrepancies of every configured platform, computed from the database
 * only (rules, member data and the last scan), so it's cheap to call.
 *
 * Unfiltered by permissions — internal. Views use
 * {@link getVisibleDiscrepancies}.
 */
export async function getDiscrepancies(
  filters: DiscrepancyFilters = {},
): Promise<Discrepancy[]> {
  const providers =
    filters.provider === undefined
      ? listAccessProviders()
      : [getAccessProvider(filters.provider)].filter(
          (provider) => provider !== null,
        );
  const configured = providers.filter((provider) => provider.isConfigured());
  if (configured.length === 0) {
    return [];
  }

  const includeUnknownAccounts = filters.memberId === undefined;
  const [facts, members, accountHints] = await Promise.all([
    loadMemberFacts(
      db,
      filters.memberId === undefined ? "all" : [filters.memberId],
    ),
    includeUnknownAccounts ? loadMatchableMembers(db) : [],
    includeUnknownAccounts ? loadAccountHints() : new Map(),
  ]);

  const results: Discrepancy[] = [];
  for (const provider of configured) {
    const { context, rules } = await loadPlanContext(db, provider);
    const providerDiscrepancies = await loadProviderDiscrepancies(
      provider,
      context,
      rules,
    );
    results.push(
      ...mergeMissingIdentity(
        computeDiscrepancies({
          context,
          rules,
          facts,
          matchHints: accountHints,
          members,
          includeUnknownAccounts,
        }),
        providerDiscrepancies,
      ),
    );
  }

  return results.filter(
    (discrepancy) =>
      (filters.memberId === undefined ||
        discrepancy.memberId === filters.memberId) &&
      (filters.projectId === undefined ||
        discrepancy.delegatedProjectId === filters.projectId),
  );
}

async function loadAccountHints(): Promise<Map<string, MatchHint[]>> {
  const rows = await db.query.externalAccount.findMany({
    columns: { id: true, matchHints: true, memberId: true },
  });
  return new Map(
    rows
      .filter((row) => row.memberId === null)
      .map((row) => [row.id, row.matchHints]),
  );
}

/**
 * What the actor may see: `integrations:read` sees everything (including
 * unknown accounts); a project leader sees targets delegated to their
 * projects; every member sees their own discrepancies.
 */
export async function getVisibleDiscrepancies(
  permissions: MemberPermissions,
  filters: DiscrepancyFilters = {},
): Promise<Discrepancy[]> {
  const discrepancies = await getDiscrepancies(filters);
  if (can(permissions, "integrations", "read")) {
    return discrepancies;
  }
  return discrepancies.filter(
    (discrepancy) =>
      discrepancy.memberId === permissions.memberId ||
      (discrepancy.delegatedProjectId !== null &&
        canManageProject(permissions, discrepancy.delegatedProjectId)),
  );
}
