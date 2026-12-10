import type { MemberStatus } from "@/lib/schemas/members";

import { compareText, maxLevel, targetKey } from "./catalog";
import type {
  AccessReason,
  AccessRuleInput,
  ExpectedGrant,
  MemberFacts,
} from "./types";

const STATUS_LABELS: Record<MemberStatus, string> = {
  new: "nowy",
  active: "aktywny",
  inactive: "nieaktywny",
  honorary: "honorowy",
};

/** The reason the rule applies to the member, or null when it doesn't. */
function matchRule(
  facts: MemberFacts,
  rule: AccessRuleInput,
): AccessReason | null {
  const reason = (label: string): AccessReason => ({
    subjectType: rule.subjectType,
    subjectId: rule.subjectId,
    label,
  });

  switch (rule.subjectType) {
    case "member_status": {
      return rule.statuses?.includes(facts.status) === true
        ? reason(`status: ${STATUS_LABELS[facts.status]}`)
        : null;
    }
    case "section": {
      const section = facts.sections.find(({ id }) => id === rule.subjectId);
      return section === undefined ? null : reason(`sekcja ${section.name}`);
    }
    case "role_definition": {
      const role = facts.roles.find(({ id }) => id === rule.subjectId);
      return role === undefined ? null : reason(`rola ${role.name}`);
    }
    case "team": {
      const team = facts.teams.find(({ id }) => id === rule.subjectId);
      return team === undefined
        ? null
        : reason(`zespół ${team.name} (${team.projectName})`);
    }
    case "project": {
      const project = facts.projects.find(({ id }) => id === rule.subjectId);
      return project === undefined ? null : reason(`projekt ${project.name}`);
    }
  }
}

/**
 * What the member should hold on every platform according to the rules.
 * Several rules for one target merge into one grant with all reasons and
 * the highest level, so a single remaining reason keeps the access.
 */
export function computeExpectedAccess(
  facts: MemberFacts,
  rules: readonly AccessRuleInput[],
): ExpectedGrant[] {
  const grants = new Map<string, ExpectedGrant>();
  for (const rule of rules) {
    const reason = matchRule(facts, rule);
    if (reason === null) {
      continue;
    }
    const key = targetKey(rule.target);
    const existing = grants.get(key);
    if (existing === undefined) {
      grants.set(key, {
        memberId: facts.memberId,
        target: rule.target,
        level: rule.level,
        reasons: [reason],
      });
    } else {
      existing.level = maxLevel(rule.target.kind, existing.level, rule.level);
      existing.reasons.push(reason);
    }
  }
  return [...grants.entries()]
    .toSorted(([a], [b]) => compareText(a, b))
    .map(([, grant]) => grant);
}

export function computeExpectedAccessForMembers(
  facts: readonly MemberFacts[],
  rules: readonly AccessRuleInput[],
): ExpectedGrant[] {
  return facts.flatMap((memberFacts) =>
    computeExpectedAccess(memberFacts, rules),
  );
}
