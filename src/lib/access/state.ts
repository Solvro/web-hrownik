import { and, eq, exists, inArray, or } from "drizzle-orm";

import type { DatabaseExecutor } from "@/db";
import {
  accessException,
  accessRule,
  accessTarget,
  externalAccount,
  externalMembership,
} from "@/db/schema/access";
import { project, team } from "@/db/schema/projects";
import { roleDefinition } from "@/db/schema/roles";
import { section } from "@/db/schema/sections";

import { computeDelegations } from "./authorization";
import { targetKey } from "./catalog";
import type { PlanContext } from "./plan";
import type { AccessProvider } from "./providers/types";
import type {
  AccessExceptionState,
  AccessProviderKey,
  AccessRuleInput,
  AccessSubjectType,
  AccountState,
  MembershipFact,
  TargetState,
} from "./types";

/**
 * Every rule whose subject still exists. A rule's subject isn't a foreign
 * key (it points at a different table per subject type), so rules left
 * behind by a deleted section/role/team/project are ignored here and
 * removed with {@link deleteRulesForSubject}.
 */
export async function loadAccessRules(
  executor: DatabaseExecutor,
): Promise<AccessRuleInput[]> {
  const subjectExists = (
    subjectType: AccessSubjectType,
    table:
      typeof section | typeof roleDefinition | typeof team | typeof project,
  ) =>
    and(
      eq(accessRule.subjectType, subjectType),
      exists(
        executor
          .select({ id: table.id })
          .from(table)
          .where(eq(table.id, accessRule.subjectId)),
      ),
    );
  const rows = await executor
    .select()
    .from(accessRule)
    .where(
      or(
        eq(accessRule.subjectType, "member_status"),
        subjectExists("section", section),
        subjectExists("role_definition", roleDefinition),
        subjectExists("team", team),
        subjectExists("project", project),
        subjectExists("project_leads", project),
      ),
    );
  return rows.map((row) => ({
    id: row.id,
    provider: row.provider,
    subjectType: row.subjectType,
    subjectId: row.subjectId,
    statuses: row.statuses,
    target: { provider: row.provider, kind: row.targetKind, id: row.targetId },
    targetLabel: row.targetLabel,
    level: row.accessLevel,
  }));
}

/** For mutations deleting a section, role, team or project. */
export async function deleteRulesForSubject(
  executor: DatabaseExecutor,
  subjectType: Exclude<AccessSubjectType, "member_status" | "project_leads">,
  subjectId: string,
): Promise<void> {
  // A project takes the rules about its leaders with it.
  await executor
    .delete(accessRule)
    .where(
      and(
        inArray(
          accessRule.subjectType,
          subjectType === "project"
            ? [subjectType, "project_leads"]
            : [subjectType],
        ),
        eq(accessRule.subjectId, subjectId),
      ),
    );
}

export async function loadTeamProjects(
  executor: DatabaseExecutor,
): Promise<Map<string, string>> {
  const rows = await executor
    .select({ id: team.id, projectId: team.projectId })
    .from(team);
  return new Map(rows.map((row) => [row.id, row.projectId]));
}

export interface ProviderSnapshot {
  accounts: AccountState[];
  memberships: MembershipFact[];
  exceptions: AccessExceptionState[];
  targets: TargetState[];
}

/** The last stored snapshot of one platform plus its exceptions and target catalogue. */
export async function loadProviderSnapshot(
  executor: DatabaseExecutor,
  provider: AccessProviderKey,
): Promise<ProviderSnapshot> {
  const [accounts, memberships, exceptions, targets] = await Promise.all([
    executor
      .select()
      .from(externalAccount)
      .where(eq(externalAccount.provider, provider)),
    executor
      .select()
      .from(externalMembership)
      .where(eq(externalMembership.provider, provider)),
    executor
      .select()
      .from(accessException)
      .where(eq(accessException.provider, provider)),
    executor
      .select()
      .from(accessTarget)
      .where(eq(accessTarget.provider, provider)),
  ]);

  return {
    accounts: accounts.map((row) => ({
      id: row.id,
      provider: row.provider,
      externalId: row.externalId,
      handle: row.handle,
      displayName: row.displayName,
      memberId: row.memberId,
      disposition: row.disposition,
      isBot: row.isBot,
      isOwner: row.isOwner,
    })),
    memberships: memberships.map((row) => ({
      accountId: row.externalAccountId,
      target: {
        provider: row.provider,
        kind: row.targetKind,
        id: row.targetId,
      },
      state: row.state,
      level: row.accessLevel,
      externalRef: row.externalRef,
      expiresAt: row.expiresAt,
      detail: row.detail,
    })),
    exceptions: exceptions.map((row) => ({
      id: row.id,
      provider: row.provider,
      kind: row.kind,
      memberId: row.memberId,
      accountId: row.externalAccountId,
      target: {
        provider: row.provider,
        kind: row.targetKind,
        id: row.targetId,
      },
      reason: row.reason,
      expiresAt: row.expiresAt,
    })),
    targets: targets.map((row) => ({
      id: row.id,
      target: { provider: row.provider, kind: row.kind, id: row.externalId },
      label: row.label,
      parentExternalId: row.parentExternalId,
      metadata: row.metadata,
      manageable: row.manageable,
      delegationDisabled: row.delegationDisabled,
      deletedAt: row.deletedAt,
      seenAt: row.seenAt,
    })),
  };
}

export function buildPlanContext(
  provider: AccessProvider,
  snapshot: ProviderSnapshot,
  rules: readonly AccessRuleInput[],
  teamProjects: ReadonlyMap<string, string>,
  now: Date,
): PlanContext {
  const providerRules = rules.filter((rule) => rule.provider === provider.key);
  return {
    provider: {
      key: provider.key,
      rootTarget: provider.getRootTarget(),
      capabilities: provider.capabilities,
    },
    ...snapshot,
    managedTargetKeys: new Set(
      providerRules.map((rule) => targetKey(rule.target)),
    ),
    delegations: computeDelegations({
      rules: providerRules,
      targets: snapshot.targets,
      teamProjects,
      hasElevatedPermissions: (target) =>
        provider.targetHasElevatedPermissions?.(target) ?? false,
    }),
    now,
  };
}

/** Rules, teams and the platform snapshot, ready for planning. */
export async function loadPlanContext(
  executor: DatabaseExecutor,
  provider: AccessProvider,
  now = new Date(),
): Promise<{ context: PlanContext; rules: AccessRuleInput[] }> {
  const [rules, teamProjects, snapshot] = await Promise.all([
    loadAccessRules(executor),
    loadTeamProjects(executor),
    loadProviderSnapshot(executor, provider.key),
  ]);
  return {
    context: buildPlanContext(provider, snapshot, rules, teamProjects, now),
    rules,
  };
}
