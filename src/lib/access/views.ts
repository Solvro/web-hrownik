import {
  and,
  asc,
  count,
  desc,
  eq,
  gt,
  inArray,
  isNull,
  ne,
  or,
  sql,
} from "drizzle-orm";

import { db } from "@/db";
import {
  accessEvent,
  accessException,
  accessOperation,
  accessRule,
  accessTarget,
  externalAccount,
  externalMembership,
} from "@/db/schema/access";
import { member } from "@/db/schema/members";
import { project, team } from "@/db/schema/projects";
import { roleDefinition } from "@/db/schema/roles";
import { section } from "@/db/schema/sections";
import type { MemberPermissions } from "@/lib/permissions";
import { can, canManageProject } from "@/lib/permissions";

import type { DelegationStatus } from "./authorization";
import { computeDelegations, explainDelegation } from "./authorization";
import { isRootTarget, targetKey } from "./catalog";
import { groupDashboardDiscrepancies } from "./dashboard";
import type { DashboardAccessGroup } from "./dashboard";
import { formatHandle, levelLabel } from "./describe";
import { getVisibleDiscrepancies } from "./discrepancies";
import { computeExpectedAccess } from "./expected";
import { loadMemberFacts } from "./facts";
import { getAccessProvider, listAccessProviders } from "./providers/registry";
import { loadRepoLabels } from "./repo-labels";
import {
  loadAccessRules,
  loadProviderSnapshot,
  loadTeamProjects,
} from "./state";
import type {
  AccessProviderKey,
  AccessSubjectType,
  AccessTargetKind,
  Discrepancy,
  ExpectedGrant,
  MembershipState,
  TargetRef,
  TargetState,
} from "./types";

/*
 * Read models for the access UI. Pages call these (server-side) and hand
 * plain data to the components in `src/components/access/`.
 */

/** „Jan Kowalski (@jan)"; either part alone; „—" when both are missing. */
function formatSubject(name: string | null, handle: string | null): string {
  if (name !== null && name !== "") {
    return handle === null ? name : `${name} (${handle})`;
  }
  return handle ?? "—";
}

export interface IntegrationProvider {
  key: AccessProviderKey;
  label: string;
}

/** Registered and configured platforms; an empty list hides integration UI. */
export function listIntegrationProviders(): IntegrationProvider[] {
  return listAccessProviders()
    .filter((provider) => provider.isConfigured())
    .map(({ key, label }) => ({ key, label }));
}

/** Target names by `targetKey`, from the catalogue and rule labels. */
export async function loadTargetLabels(
  provider?: AccessProviderKey,
): Promise<Record<string, string>> {
  const [repoLabels, rules, targets] = await Promise.all([
    loadRepoLabels(),
    db
      .select()
      .from(accessRule)
      .where(
        provider === undefined ? undefined : eq(accessRule.provider, provider),
      ),
    db
      .select()
      .from(accessTarget)
      .where(
        provider === undefined
          ? undefined
          : eq(accessTarget.provider, provider),
      ),
  ]);
  const labels: Record<string, string> = repoLabels;
  for (const rule of rules) {
    if (rule.targetLabel !== null) {
      labels[
        targetKey({
          provider: rule.provider,
          kind: rule.targetKind,
          id: rule.targetId,
        })
      ] = rule.targetLabel;
    }
  }
  for (const row of targets) {
    labels[
      targetKey({ provider: row.provider, kind: row.kind, id: row.externalId })
    ] = row.label;
  }
  return labels;
}

export async function loadMemberNames(
  memberIds: readonly (string | null)[],
): Promise<Record<string, string>> {
  const ids = [...new Set(memberIds.filter((id): id is string => id !== null))];
  if (ids.length === 0) {
    return {};
  }
  const rows = await db
    .select({ id: member.id, fullName: member.fullName })
    .from(member)
    .where(inArray(member.id, ids));
  return Object.fromEntries(rows.map((row) => [row.id, row.fullName]));
}

export interface DiscrepancyCounts {
  total: number;
  byMember: Record<string, number>;
  byKind: Partial<Record<Discrepancy["kind"], number>>;
}

export function countDiscrepancies(
  discrepancies: readonly Discrepancy[],
): DiscrepancyCounts {
  const counts: DiscrepancyCounts = { total: 0, byMember: {}, byKind: {} };
  for (const discrepancy of discrepancies) {
    counts.total += 1;
    counts.byKind[discrepancy.kind] =
      (counts.byKind[discrepancy.kind] ?? 0) + 1;
    if (discrepancy.memberId !== null) {
      counts.byMember[discrepancy.memberId] =
        (counts.byMember[discrepancy.memberId] ?? 0) + 1;
    }
  }
  return counts;
}

/** Open discrepancies the actor may see, or null without any configured platform. */
export async function getVisibleDiscrepancyCounts(
  permissions: MemberPermissions,
  provider?: AccessProviderKey,
): Promise<DiscrepancyCounts | null> {
  if (listIntegrationProviders().length === 0) {
    return null;
  }
  return countDiscrepancies(
    await getVisibleDiscrepancies(permissions, { provider }),
  );
}

export interface DashboardAccessSummary {
  key: AccessProviderKey;
  label: string;
  total: number;
  /** Listed under the platform's accounts, not its discrepancies. */
  unknownAccounts: number;
  groups: DashboardAccessGroup[];
}

/** Per platform: how many discrepancies the actor sees, in friendly groups. */
export async function getDashboardAccessSummary(
  permissions: MemberPermissions,
): Promise<DashboardAccessSummary[]> {
  const providers = listIntegrationProviders();
  if (providers.length === 0) {
    return [];
  }
  const discrepancies = await getVisibleDiscrepancies(permissions);
  return providers.map(({ key, label }) => {
    const own = discrepancies.filter(({ provider }) => provider === key);
    return {
      key,
      label,
      total: own.length,
      unknownAccounts: own.filter(({ kind }) => kind === "unknown_account")
        .length,
      groups: groupDashboardDiscrepancies(own),
    };
  });
}

/** Discrepancies with everything needed to render them. */
export async function loadDiscrepancyView(
  permissions: MemberPermissions,
  filters: { provider?: AccessProviderKey; memberId?: string },
) {
  const discrepancies = await getVisibleDiscrepancies(permissions, filters);
  const [targets, members] = await Promise.all([
    loadTargetLabels(filters.provider),
    loadMemberNames([
      ...discrepancies.map(({ memberId }) => memberId),
      ...discrepancies.flatMap(({ candidates }) =>
        candidates.map(({ memberId }) => memberId),
      ),
    ]),
  ]);
  return { discrepancies, labels: { targets, members } };
}

export interface MemberAccessTarget {
  target: TargetRef;
  label: string;
  expected: ExpectedGrant | null;
  actual: { state: MembershipState; level: string | null } | null;
  exception: { kind: "keep" | "skip"; reason: string } | null;
}

export interface MemberAccessProvider {
  key: AccessProviderKey;
  label: string;
  account: {
    id: string;
    handle: string | null;
    displayName: string | null;
    avatarUrl: string | null;
    linkSource: "oauth" | "manual" | "matched" | null;
  } | null;
  targets: MemberAccessTarget[];
  discrepancies: Discrepancy[];
}

/**
 * The member's access per configured platform: linked account, every
 * expected or held target with its state, and open discrepancies.
 *
 * Authorization: `integrations:read` and the member themselves see all of
 * it; project leaders only see targets delegated to projects they manage
 * (no account, no exception reasons); everyone else gets nothing.
 */
export async function getMemberAccess(
  memberId: string,
  permissions: MemberPermissions,
): Promise<MemberAccessProvider[]> {
  const providers = listIntegrationProviders();
  if (providers.length === 0) {
    return [];
  }
  const full =
    can(permissions, "integrations", "read") ||
    permissions.memberId === memberId;
  if (!full && permissions.leadProjectIds.length === 0) {
    return [];
  }
  const delegatedToLeader = full
    ? null
    : await leaderDelegatedTargets(permissions);
  const [facts, rules, accounts, exceptions, labels, discrepancies] =
    await Promise.all([
      loadMemberFacts(db, [memberId]),
      loadAccessRules(db),
      db.query.externalAccount.findMany({
        where: eq(externalAccount.memberId, memberId),
        with: { memberships: true },
      }),
      db.query.accessException.findMany({
        where: or(
          eq(accessException.memberId, memberId),
          inArray(
            accessException.externalAccountId,
            db
              .select({ id: externalAccount.id })
              .from(externalAccount)
              .where(eq(externalAccount.memberId, memberId)),
          ),
        ),
      }),
      loadTargetLabels(),
      getVisibleDiscrepancies(permissions, { memberId }),
    ]);
  const expected =
    facts.length === 0 ? [] : computeExpectedAccess(facts[0], rules);

  const result = providers.map(({ key, label }) => {
    const account = accounts.find((row) => row.provider === key) ?? null;
    const targets = new Map<string, MemberAccessTarget>();
    const entry = (target: TargetRef) => {
      const keyOfTarget = targetKey(target);
      const existing = targets.get(keyOfTarget);
      if (existing !== undefined) {
        return existing;
      }
      const created: MemberAccessTarget = {
        target,
        label: labels[keyOfTarget] ?? target.id,
        expected: null,
        actual: null,
        exception: null,
      };
      targets.set(keyOfTarget, created);
      return created;
    };
    for (const grant of expected.filter(
      ({ target }) => target.provider === key,
    )) {
      entry(grant.target).expected = grant;
    }
    for (const membership of account?.memberships ?? []) {
      entry({
        provider: key,
        kind: membership.targetKind,
        id: membership.targetId,
      }).actual = { state: membership.state, level: membership.accessLevel };
    }
    for (const exception of full ? exceptions : []) {
      if (exception.provider !== key) {
        continue;
      }
      const target = targets.get(
        targetKey({
          provider: key,
          kind: exception.targetKind,
          id: exception.targetId,
        }),
      );
      if (target !== undefined) {
        target.exception = { kind: exception.kind, reason: exception.reason };
      }
    }
    const visibleTargets = [...targets.values()].filter(
      (item) =>
        delegatedToLeader === null ||
        delegatedToLeader.has(targetKey(item.target)),
    );
    return {
      key,
      label,
      account:
        account === null || !full
          ? null
          : {
              id: account.id,
              handle: account.handle,
              displayName: account.displayName,
              avatarUrl: account.avatarUrl,
              linkSource: account.linkSource,
            },
      targets: visibleTargets.toSorted((a, b) =>
        a.label.localeCompare(b.label, "pl"),
      ),
      discrepancies: discrepancies
        .filter(
          (discrepancy) =>
            discrepancy.provider === key &&
            (delegatedToLeader === null ||
              (discrepancy.target !== null &&
                delegatedToLeader.has(targetKey(discrepancy.target)))),
        )
        .map((discrepancy) =>
          full ? discrepancy : { ...discrepancy, account: null },
        ),
    };
  });
  return full ? result : result.filter(({ targets }) => targets.length > 0);
}

/** Keys of the targets delegated to a project the actor manages. */
async function leaderDelegatedTargets(
  permissions: MemberPermissions,
): Promise<Set<string>> {
  const [rules, teamProjects] = await Promise.all([
    loadAccessRules(db),
    loadTeamProjects(db),
  ]);
  const keys = new Set<string>();
  for (const provider of listIntegrationProviders()) {
    const impl = getAccessProvider(provider.key);
    const snapshot = await loadProviderSnapshot(db, provider.key);
    const delegations = computeDelegations({
      rules: rules.filter((rule) => rule.provider === provider.key),
      targets: snapshot.targets,
      teamProjects,
      hasElevatedPermissions: (target) =>
        impl?.targetHasElevatedPermissions?.(target) ?? false,
    });
    for (const [key, projectId] of delegations) {
      if (canManageProject(permissions, projectId)) {
        keys.add(key);
      }
    }
  }
  return keys;
}

export interface SubjectOption {
  id: string;
  name: string;
}

export interface AccessSubjectOptions {
  sections: SubjectOption[];
  roles: SubjectOption[];
  teams: SubjectOption[];
  projects: SubjectOption[];
}

/** Pickers of the rule dialog: who a rule can be about. */
export async function loadSubjectOptions(): Promise<AccessSubjectOptions> {
  const [sections, roles, teams, projects] = await Promise.all([
    db
      .select({ id: section.id, name: section.name })
      .from(section)
      .orderBy(asc(section.name)),
    db
      .select({ id: roleDefinition.id, name: roleDefinition.name })
      .from(roleDefinition)
      .orderBy(asc(roleDefinition.name)),
    db
      .select({ id: team.id, name: team.name, projectName: project.name })
      .from(team)
      .innerJoin(project, eq(team.projectId, project.id))
      .orderBy(asc(project.name), asc(team.name)),
    db
      .select({ id: project.id, name: project.name })
      .from(project)
      .orderBy(asc(project.name)),
  ]);
  return {
    sections,
    roles,
    teams: teams.map((row) => ({
      id: row.id,
      name: `${row.name} (${row.projectName})`,
    })),
    projects,
  };
}

export interface AccessRuleRow {
  id: string;
  provider: AccessProviderKey;
  subjectType: AccessSubjectType;
  subjectId: string | null;
  statuses: string[] | null;
  targetKind: AccessTargetKind;
  targetId: string;
  targetLabel: string;
  accessLevel: string | null;
}

export interface AccessTargetRow {
  id: string;
  kind: AccessTargetKind;
  externalId: string;
  label: string;
  manageable: boolean;
  delegationDisabled: boolean;
  deleted: boolean;
}

/** Rules of one platform, optionally only those about one subject. */
export async function listAccessRules(
  permissions: MemberPermissions,
  provider: AccessProviderKey | null,
  subject?: { type: AccessSubjectType; id: string },
): Promise<AccessRuleRow[]> {
  if (!can(permissions, "integrations", "read")) {
    return [];
  }
  const [rules, labels] = await Promise.all([
    db
      .select()
      .from(accessRule)
      .where(
        and(
          provider === null ? undefined : eq(accessRule.provider, provider),
          subject === undefined
            ? undefined
            : and(
                eq(accessRule.subjectType, subject.type),
                eq(accessRule.subjectId, subject.id),
              ),
        ),
      )
      .orderBy(asc(accessRule.createdAt)),
    loadTargetLabels(provider ?? undefined),
  ]);
  return rules.map((rule) => ({
    id: rule.id,
    provider: rule.provider,
    subjectType: rule.subjectType,
    subjectId: rule.subjectId,
    statuses: rule.statuses,
    targetKind: rule.targetKind,
    targetId: rule.targetId,
    targetLabel:
      labels[
        targetKey({
          provider: rule.provider,
          kind: rule.targetKind,
          id: rule.targetId,
        })
      ] ?? rule.targetId,
    accessLevel: rule.accessLevel,
  }));
}

/** The `access_target` catalogue of one platform, for pickers. */
export async function listAccessTargets(
  provider: AccessProviderKey,
): Promise<AccessTargetRow[]> {
  const rows = await db
    .select()
    .from(accessTarget)
    .where(eq(accessTarget.provider, provider))
    .orderBy(asc(accessTarget.label));
  return (
    rows
      // A drive removed from HRownik is gone from the pickers, not „missing".
      .filter((row) => row.kind !== "drive" || row.deletedAt === null)
      .map((row) => ({
        id: row.id,
        kind: row.kind,
        externalId: row.externalId,
        label: row.label,
        manageable: row.manageable,
        delegationDisabled: row.delegationDisabled,
        deleted: row.deletedAt !== null,
      }))
  );
}

export interface ExternalAccountException {
  id: string;
  kind: "keep" | "skip";
  /** Null when the exception covers the whole platform. */
  targetLabel: string | null;
  reason: string;
}

export interface ExternalAccountRow {
  id: string;
  handle: string | null;
  displayName: string | null;
  avatarUrl: string | null;
  disposition: "unmatched" | "ignored";
  ignoreReason: string | null;
  isBot: boolean;
  isOwner: boolean;
  lastSeenAt: Date | null;
  firstSeenAt: Date;
  /** Role in the organization/guild, when the platform reports one. */
  orgRole: string | null;
  /** Names of the teams/roles the account holds. */
  teams: string[];
  /** The unknown-account discrepancy with candidates and removal, if any. */
  discrepancy: Discrepancy | null;
  /** Active exceptions of this account. */
  exceptions: ExternalAccountException[];
}

/** Holds a membership or a pending invitation, or is an outside collaborator. */
function isOnPlatform(provider: AccessProviderKey) {
  const holdsSomething = inArray(
    externalAccount.id,
    db
      .select({ id: externalMembership.externalAccountId })
      .from(externalMembership)
      .where(
        and(
          eq(externalMembership.provider, provider),
          ne(externalMembership.state, "invite_failed"),
        ),
      ),
  );
  // A full scan stores no membership for an outside collaborator unless they
  // work on a project repository, and removes the mark once they are gone.
  return or(
    holdsSomething,
    sql`${externalAccount.metadata}->>'outsideCollaborator' = 'true'`,
  );
}

/**
 * Accounts on the platform without a member: unknown and ignored ones. Those
 * that left or were removed stay stored (audit, re-linking) but aren't listed.
 */
export async function listExternalAccounts(
  provider: AccessProviderKey,
  permissions: MemberPermissions,
): Promise<ExternalAccountRow[]> {
  if (!can(permissions, "integrations", "read")) {
    return [];
  }
  const [accounts, discrepancies, exceptions, labels] = await Promise.all([
    db
      .select()
      .from(externalAccount)
      .where(
        and(
          eq(externalAccount.provider, provider),
          inArray(externalAccount.disposition, ["unmatched", "ignored"]),
          isOnPlatform(provider),
        ),
      )
      .orderBy(asc(externalAccount.handle)),
    getVisibleDiscrepancies(permissions, { provider }),
    db
      .select()
      .from(accessException)
      .where(
        and(
          eq(accessException.provider, provider),
          or(
            isNull(accessException.expiresAt),
            gt(accessException.expiresAt, new Date()),
          ),
        ),
      )
      .orderBy(asc(accessException.createdAt)),
    loadTargetLabels(provider),
  ]);
  const held = await db
    .select({
      accountId: externalMembership.externalAccountId,
      label: accessTarget.label,
      kind: externalMembership.targetKind,
      level: externalMembership.accessLevel,
    })
    .from(externalMembership)
    .innerJoin(
      accessTarget,
      and(
        eq(accessTarget.provider, externalMembership.provider),
        eq(accessTarget.kind, externalMembership.targetKind),
        eq(accessTarget.externalId, externalMembership.targetId),
      ),
    )
    .where(
      and(
        eq(externalMembership.provider, provider),
        inArray(externalMembership.targetKind, [
          "github_team",
          "discord_role",
          "drive",
        ]),
      ),
    );
  const teamsByAccount = new Map<string, string[]>();
  for (const row of held) {
    teamsByAccount.set(row.accountId, [
      ...(teamsByAccount.get(row.accountId) ?? []),
      row.kind === "drive"
        ? `${row.label} (${levelLabel(row.level)})`
        : row.label,
    ]);
  }
  const byAccount = new Map(
    discrepancies
      .filter(({ kind }) => kind === "unknown_account")
      .map((discrepancy) => [discrepancy.account?.accountId, discrepancy]),
  );
  // A Google address that is on no drive is only a note about someone.
  const listed = accounts.filter(
    (account) =>
      provider !== "google_drive" ||
      account.disposition === "ignored" ||
      teamsByAccount.has(account.id),
  );
  return listed.map((account) => ({
    id: account.id,
    handle: account.handle,
    displayName: account.displayName,
    avatarUrl: account.avatarUrl,
    disposition: account.disposition === "ignored" ? "ignored" : "unmatched",
    ignoreReason: account.ignoreReason,
    isBot: account.isBot,
    isOwner: account.isOwner,
    lastSeenAt: account.lastSeenAt,
    firstSeenAt: account.firstSeenAt,
    orgRole:
      typeof account.metadata.orgRole === "string"
        ? account.metadata.orgRole
        : null,
    teams: teamsByAccount.get(account.id)?.toSorted() ?? [],
    discrepancy: byAccount.get(account.id) ?? null,
    exceptions: exceptions
      .filter(({ externalAccountId }) => externalAccountId === account.id)
      .map((row) => {
        const target = { provider, kind: row.targetKind, id: row.targetId };
        return {
          id: row.id,
          kind: row.kind,
          targetLabel: isRootTarget(target)
            ? null
            : (labels[targetKey(target)] ?? row.targetId),
          reason: row.reason,
        };
      }),
  }));
}

export interface AccessExceptionRow {
  id: string;
  kind: "keep" | "skip";
  targetKind: AccessTargetKind;
  targetId: string;
  targetLabel: string;
  subjectLabel: string;
  reason: string;
  expiresAt: Date | null;
  createdAt: Date;
}

export async function listAccessExceptions(
  permissions: MemberPermissions,
  provider: AccessProviderKey,
): Promise<AccessExceptionRow[]> {
  if (!can(permissions, "integrations", "read")) {
    return [];
  }
  const [rows, labels] = await Promise.all([
    db.query.accessException.findMany({
      where: eq(accessException.provider, provider),
      with: { account: true, member: true },
      orderBy: desc(accessException.createdAt),
    }),
    loadTargetLabels(provider),
  ]);
  return rows.map((row) => ({
    id: row.id,
    kind: row.kind,
    targetKind: row.targetKind,
    targetId: row.targetId,
    targetLabel:
      labels[targetKey({ provider, kind: row.targetKind, id: row.targetId })] ??
      row.targetId,
    subjectLabel:
      row.granteeTargetId === null
        ? (row.member?.fullName ??
          (row.account?.handle === null || row.account?.handle === undefined
            ? (row.account?.externalId ?? "—")
            : formatHandle(row.account.handle)))
        : `zespół ${labels[targetKey({ provider, kind: "github_team", id: row.granteeTargetId })] ?? row.granteeTargetId}`,
    reason: row.reason,
    expiresAt: row.expiresAt,
    createdAt: row.createdAt,
  }));
}

export interface AccessEventRow {
  id: string;
  provider: AccessProviderKey;
  action: string;
  targetLabel: string | null;
  subject: string;
  result: "ok" | "error";
  detail: string | null;
  triggeredBy: string | null;
  createdAt: Date;
}

/** One page of the audit log, newest first. */
export async function listAccessEvents(
  permissions: MemberPermissions,
  filters: {
    provider?: AccessProviderKey;
    memberId?: string;
    page: number;
    pageSize: number;
  },
): Promise<{ rows: AccessEventRow[]; total: number }> {
  if (!can(permissions, "integrations", "read")) {
    return { rows: [], total: 0 };
  }
  const where = and(
    filters.provider === undefined
      ? undefined
      : eq(accessEvent.provider, filters.provider),
    filters.memberId === undefined
      ? undefined
      : eq(accessEvent.memberId, filters.memberId),
  );
  const [rows, [{ total }], labels] = await Promise.all([
    db
      .select()
      .from(accessEvent)
      .where(where)
      .orderBy(desc(accessEvent.createdAt))
      .limit(filters.pageSize)
      .offset((filters.page - 1) * filters.pageSize),
    db.select({ total: count() }).from(accessEvent).where(where),
    loadTargetLabels(filters.provider),
  ]);
  const names = await loadMemberNames(
    rows.map(({ triggeredByMemberId }) => triggeredByMemberId),
  );
  return {
    total,
    rows: rows.map((row) => {
      const account = row.subjectSnapshot.account;
      const handle =
        account === null
          ? null
          : account.handle === null
            ? account.externalId
            : formatHandle(account.handle);
      return {
        id: row.id,
        provider: row.provider,
        action: row.action,
        targetLabel:
          row.targetKind === null || row.targetId === null
            ? null
            : (labels[
                targetKey({
                  provider: row.provider,
                  kind: row.targetKind,
                  id: row.targetId,
                })
              ] ?? row.targetId),
        subject: formatSubject(row.subjectSnapshot.memberName, handle),
        result: row.result,
        detail: row.detail,
        triggeredBy:
          row.triggeredByMemberId === null
            ? null
            : (names[row.triggeredByMemberId] ?? null),
        createdAt: row.createdAt,
      };
    }),
  };
}

export interface OpenOperationRow {
  id: string;
  provider: AccessProviderKey;
  kind: (typeof accessOperation.$inferSelect)["kind"];
  target: TargetRef;
  targetLabel: string;
  subject: string;
  status: "pending" | "failed";
  attempts: number;
  lastError: string | null;
  nextAttemptAt: Date | null;
  level: string | null;
  previousLevel: string | null;
}

/** Operations waiting for a retry or failed for good. */
export async function listOpenOperations(
  permissions: MemberPermissions,
  provider: AccessProviderKey,
  memberId?: string,
): Promise<OpenOperationRow[]> {
  if (!can(permissions, "integrations", "read")) {
    return [];
  }
  const [rows, labels] = await Promise.all([
    db.query.accessOperation.findMany({
      where: and(
        eq(accessOperation.provider, provider),
        inArray(accessOperation.status, ["pending", "failed"]),
        memberId === undefined
          ? undefined
          : eq(accessOperation.memberId, memberId),
      ),
      orderBy: desc(accessOperation.updatedAt),
      limit: 100,
    }),
    loadTargetLabels(provider),
  ]);
  return rows.map((row) => {
    const target = { provider, kind: row.targetKind, id: row.targetId };
    const handle = row.accountSnapshot?.handle ?? null;
    return {
      id: row.id,
      provider,
      kind: row.kind,
      target,
      targetLabel: labels[targetKey(target)] ?? row.targetId,
      subject: formatSubject(
        row.payload.memberName,
        handle === null ? null : formatHandle(handle),
      ),
      status: row.status === "failed" ? "failed" : "pending",
      attempts: row.attempts,
      lastError: row.lastError,
      nextAttemptAt: row.nextAttemptAt,
      level: row.accessLevel,
      previousLevel: row.payload.previousLevel,
    };
  });
}

export interface TargetDelegationRow {
  target: TargetRef;
  label: string;
  /** access_target.id; null until a scan has seen the target. */
  accessTargetId: string | null;
  delegationDisabled: boolean;
  status: DelegationStatus;
  projectName: string | null;
}

/** For each target with rules: whether (and to which project) it is delegated, or why not. */
export async function listTargetDelegations(
  permissions: MemberPermissions,
  providerKey: AccessProviderKey,
): Promise<TargetDelegationRow[]> {
  const provider = getAccessProvider(providerKey);
  if (provider === null || !can(permissions, "integrations", "read")) {
    return [];
  }
  const [rules, snapshot, teamProjects, labels, projects] = await Promise.all([
    loadAccessRules(db),
    loadProviderSnapshot(db, providerKey),
    loadTeamProjects(db),
    loadTargetLabels(providerKey),
    db.select({ id: project.id, name: project.name }).from(project),
  ]);
  const providerRules = rules.filter((rule) => rule.provider === providerKey);
  const input = {
    rules: providerRules,
    targets: snapshot.targets,
    teamProjects,
    hasElevatedPermissions: (target: TargetState) =>
      provider.targetHasElevatedPermissions?.(target) ?? false,
  };
  const projectNames = new Map(projects.map((row) => [row.id, row.name]));
  const seen = new Map<string, TargetRef>();
  for (const rule of providerRules) {
    seen.set(targetKey(rule.target), rule.target);
  }
  return [...seen.entries()]
    .map(([key, target]) => {
      const state = snapshot.targets.find(
        (candidate) => targetKey(candidate.target) === key,
      );
      const status = explainDelegation(target, input);
      return {
        target,
        label: labels[key] ?? target.id,
        accessTargetId: state?.id ?? null,
        delegationDisabled: state?.delegationDisabled ?? false,
        status,
        projectName: status.delegated
          ? (projectNames.get(status.projectId) ?? null)
          : null,
      };
    })
    .toSorted((a, b) => a.label.localeCompare(b.label, "pl"));
}
