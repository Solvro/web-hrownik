import type { MemberPermissions } from "@/lib/permissions";
import { can, canManageProject } from "@/lib/permissions";

import { isRootTarget, targetKey } from "./catalog";
import type {
  AccessRuleInput,
  PlannedOperation,
  TargetRef,
  TargetState,
} from "./types";

export interface DelegationInput {
  rules: readonly AccessRuleInput[];
  targets: readonly TargetState[];
  /** team id → project id */
  teamProjects: ReadonlyMap<string, string>;
  /** Provider hook, e.g. a Discord role with Administrator or Manage Roles. */
  hasElevatedPermissions: (target: TargetState) => boolean;
}

export type DelegationStatus =
  | { delegated: true; projectId: string }
  | {
      delegated: false;
      reason:
        | "platform"
        | "no_rules"
        | "not_project_only"
        | "several_projects"
        | "unknown_target"
        | "disabled"
        | "elevated";
    };

/**
 * A target is delegated to project P when every rule for it points at P or
 * one of P's teams, the board hasn't disabled delegation, and holding it
 * doesn't grant administrative powers on the platform (per the last scan,
 * so a target never scanned isn't delegated).
 * Guild/org membership is never delegated.
 */
export function explainDelegation(
  target: TargetRef,
  input: DelegationInput,
): DelegationStatus {
  if (isRootTarget(target)) {
    return { delegated: false, reason: "platform" };
  }
  const key = targetKey(target);
  const rules = input.rules.filter((rule) => targetKey(rule.target) === key);
  if (rules.length === 0) {
    return { delegated: false, reason: "no_rules" };
  }

  const projectIds = new Set<string>();
  for (const rule of rules) {
    const projectId =
      rule.subjectType === "project" || rule.subjectType === "project_leads"
        ? rule.subjectId
        : rule.subjectType === "team" && rule.subjectId !== null
          ? (input.teamProjects.get(rule.subjectId) ?? null)
          : null;
    if (projectId === null) {
      return { delegated: false, reason: "not_project_only" };
    }
    projectIds.add(projectId);
  }
  const [projectId] = projectIds;
  if (projectIds.size > 1) {
    return { delegated: false, reason: "several_projects" };
  }

  const state = input.targets.find(
    (candidate) => targetKey(candidate.target) === key,
  );
  // Without a scan there's no telling what holding the target allows.
  if (state?.seenAt == null) {
    return { delegated: false, reason: "unknown_target" };
  }
  if (state.delegationDisabled) {
    return { delegated: false, reason: "disabled" };
  }
  if (input.hasElevatedPermissions(state)) {
    return { delegated: false, reason: "elevated" };
  }
  return { delegated: true, projectId };
}

export function getDelegatedProject(
  target: TargetRef,
  input: DelegationInput,
): string | null {
  const status = explainDelegation(target, input);
  return status.delegated ? status.projectId : null;
}

/** Target key → project, for every target that has rules and is delegated. */
export function computeDelegations(
  input: DelegationInput,
): Map<string, string> {
  const delegations = new Map<string, string>();
  for (const rule of input.rules) {
    const key = targetKey(rule.target);
    if (delegations.has(key)) {
      continue;
    }
    const projectId = getDelegatedProject(rule.target, input);
    if (projectId !== null) {
      delegations.set(key, projectId);
    }
  }
  return delegations;
}

/**
 * The board (`integrations:write`) may apply anything; project leaders only
 * operations on targets delegated to their project.
 */
export function canApplyOperation(
  permissions: MemberPermissions,
  operation: Pick<PlannedOperation, "requires">,
): boolean {
  if (can(permissions, "integrations", "write")) {
    return true;
  }
  if (operation.requires === "board") {
    return false;
  }
  const projectId = operation.requires.slice("project:".length);
  return canManageProject(permissions, projectId);
}
