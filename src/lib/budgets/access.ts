import type { MemberPermissions } from "@/lib/permissions";
import { can, canManageProject } from "@/lib/permissions";

import type { EntryAccess } from "./rules";

/** Sees the club's budget and every project's: the finance team. */
export function canViewFinances(permissions: MemberPermissions): boolean {
  return can(permissions, "finances", "read") || canWriteFinances(permissions);
}

/** Decides entries, manages categories and the club's budget. */
export function canWriteFinances(permissions: MemberPermissions): boolean {
  return can(permissions, "finances", "write");
}

export interface BudgetAccess extends EntryAccess {
  canView: boolean;
}

/** The club's budget is the finance team's alone. */
export function organizationBudgetAccess(
  permissions: MemberPermissions,
): BudgetAccess {
  return {
    canView: canViewFinances(permissions),
    finance: canWriteFinances(permissions),
    lead: false,
  };
}

/** A project's budget is also open to the people who run the project. */
export function projectBudgetAccess(
  permissions: MemberPermissions,
  projectId: string,
): BudgetAccess {
  const lead = canManageProject(permissions, projectId);
  return {
    canView: lead || canViewFinances(permissions),
    finance: canWriteFinances(permissions),
    lead,
  };
}
