import { targetKey } from "@/lib/access/catalog";
import type { PlanContext, PlanInput } from "@/lib/access/plan";
import type { ProviderCapabilities } from "@/lib/access/providers/types";
import type {
  AccessExceptionState,
  AccessProviderKey,
  AccessRuleInput,
  AccountState,
  ExpectedGrant,
  MemberFacts,
  MembershipFact,
  TargetRef,
  TargetState,
} from "@/lib/access/types";

export const NOW = new Date("2026-06-01T12:00:00Z");

export const GUILD: TargetRef = {
  provider: "discord",
  kind: "discord_guild",
  id: "guild",
};
export const ORG: TargetRef = {
  provider: "github",
  kind: "github_org",
  id: "Solvro",
};

export function discordRole(id: string): TargetRef {
  return { provider: "discord", kind: "discord_role", id };
}

export function githubTeam(id: string): TargetRef {
  return { provider: "github", kind: "github_team", id };
}

export const DISCORD_CAPABILITIES: ProviderCapabilities = {
  inviteWithoutAccount: true,
  addRequiresMembership: true,
  scanObservesInvites: false,
  inviteProducesLink: true,
};

export const GITHUB_CAPABILITIES: ProviderCapabilities = {
  inviteWithoutAccount: false,
  addRequiresMembership: false,
  scanObservesInvites: true,
  inviteProducesLink: false,
};

export const DRIVE_CAPABILITIES: ProviderCapabilities = {
  inviteWithoutAccount: false,
  addRequiresMembership: false,
  scanObservesInvites: true,
  inviteProducesLink: false,
};

const PLATFORMS: Record<AccessProviderKey, PlanContext["provider"]> = {
  discord: {
    key: "discord",
    rootTarget: GUILD,
    capabilities: DISCORD_CAPABILITIES,
  },
  github: {
    key: "github",
    rootTarget: ORG,
    capabilities: GITHUB_CAPABILITIES,
  },
  // Shared drives have no platform to join.
  google_drive: {
    key: "google_drive",
    rootTarget: null,
    capabilities: DRIVE_CAPABILITIES,
  },
};

export function memberFacts(
  memberId: string,
  overrides: Partial<Omit<MemberFacts, "memberId">> = {},
): MemberFacts {
  return {
    memberId,
    fullName: `Członek ${memberId}`,
    status: "active",
    sections: [],
    roles: [],
    teams: [],
    projects: [],
    leads: [],
    ...overrides,
  };
}

let ruleCounter = 0;

export function accessRule(
  target: TargetRef,
  subject: Pick<AccessRuleInput, "subjectType"> &
    Partial<Pick<AccessRuleInput, "subjectId" | "statuses" | "level">>,
): AccessRuleInput {
  ruleCounter += 1;
  return {
    id: `rule-${ruleCounter}`,
    provider: target.provider,
    subjectId: null,
    statuses: null,
    level: null,
    targetLabel: null,
    ...subject,
    target,
  };
}

export function statusRule(
  target: TargetRef,
  statuses: AccessRuleInput["statuses"],
): AccessRuleInput {
  return accessRule(target, { subjectType: "member_status", statuses });
}

export function account(
  id: string,
  overrides: Partial<Omit<AccountState, "id">> = {},
): AccountState {
  const memberId = overrides.memberId ?? null;
  return {
    id,
    provider: "discord",
    externalId: `ext-${id}`,
    handle: `handle-${id}`,
    displayName: null,
    disposition: memberId === null ? "unmatched" : "linked",
    isBot: false,
    isOwner: false,
    ...overrides,
    memberId,
  };
}

export function membership(
  accountId: string,
  target: TargetRef,
  overrides: Partial<Omit<MembershipFact, "accountId" | "target">> = {},
): MembershipFact {
  return {
    accountId,
    target,
    state: "member",
    level: null,
    externalRef: null,
    expiresAt: null,
    detail: null,
    ...overrides,
  };
}

export function exception(
  overrides: Partial<AccessExceptionState> &
    Pick<AccessExceptionState, "kind" | "target">,
): AccessExceptionState {
  return {
    id: "exception",
    provider: overrides.target.provider,
    memberId: null,
    accountId: null,
    reason: "Powód",
    expiresAt: null,
    ...overrides,
  };
}

export function targetState(
  target: TargetRef,
  overrides: Partial<Omit<TargetState, "target">> = {},
): TargetState {
  return {
    id: `target-${target.id}`,
    target,
    label: target.id,
    parentExternalId: null,
    metadata: {},
    manageable: true,
    delegationDisabled: false,
    deletedAt: null,
    seenAt: NOW,
    ...overrides,
  };
}

/** A plan context whose managed (and scanned) targets are those of `rules`. */
export function planContext(
  provider: AccessProviderKey,
  rules: readonly AccessRuleInput[],
  overrides: Partial<PlanContext> = {},
): PlanContext {
  const providerRules = rules.filter((rule) => rule.provider === provider);
  return {
    provider: PLATFORMS[provider],
    accounts: [],
    memberships: [],
    exceptions: [],
    targets: [
      ...new Map(
        providerRules.map((rule) => [
          targetKey(rule.target),
          targetState(rule.target),
        ]),
      ).values(),
    ],
    managedTargetKeys: new Set(
      providerRules.map((rule) => targetKey(rule.target)),
    ),
    delegations: new Map(),
    now: NOW,
    ...overrides,
  };
}

export function fullPlanInput(
  context: PlanContext,
  after: readonly ExpectedGrant[],
  memberIds: readonly string[],
): PlanInput {
  return { ...context, scope: "full", memberIds, before: [], after };
}
