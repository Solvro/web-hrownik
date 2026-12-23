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

/** Why the rule applies to the member; empty when it doesn't. */
function matchRule(facts: MemberFacts, rule: AccessRuleInput): AccessReason[] {
  const reason = (label: string): AccessReason => ({
    subjectType: rule.subjectType,
    subjectId: rule.subjectId,
    label,
  });

  switch (rule.subjectType) {
    case "member_status": {
      return rule.statuses?.includes(facts.status) === true
        ? [reason(`status: ${STATUS_LABELS[facts.status]}`)]
        : [];
    }
    case "section": {
      const section = facts.sections.find(({ id }) => id === rule.subjectId);
      return section === undefined ? [] : [reason(`sekcja ${section.name}`)];
    }
    case "role_definition": {
      const role = facts.roles.find(({ id }) => id === rule.subjectId);
      return role === undefined ? [] : [reason(`rola ${role.name}`)];
    }
    case "team": {
      const team = facts.teams.find(({ id }) => id === rule.subjectId);
      return team === undefined
        ? []
        : [reason(`zespół ${team.name} (${team.projectName})`)];
    }
    case "project": {
      const project = facts.projects.find(({ id }) => id === rule.subjectId);
      return project === undefined ? [] : [reason(`projekt ${project.name}`)];
    }
    case "project_leads": {
      return facts.leads
        .filter(({ id }) => id === rule.subjectId)
        .map(({ name, via }) => reason(`lider projektu ${name}: ${via}`));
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
    const reasons = matchRule(facts, rule);
    if (reasons.length === 0) {
      continue;
    }
    const key = targetKey(rule.target);
    const existing = grants.get(key);
    if (existing === undefined) {
      grants.set(key, {
        memberId: facts.memberId,
        target: rule.target,
        level: rule.level,
        reasons,
      });
    } else {
      existing.level = maxLevel(rule.target.kind, existing.level, rule.level);
      existing.reasons.push(...reasons);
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
