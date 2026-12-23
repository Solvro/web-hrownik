import { and, eq, isNull, or, sql } from "drizzle-orm";
import { cache } from "react";

import { db } from "@/db";
import { boardSettings } from "@/db/schema/boards";
import { project, team, teamMember } from "@/db/schema/projects";
import {
  permissionGrant,
  permissionGroup,
  roleAssignment,
  roleDefinition,
  roleDefinitionPermissionGroup,
} from "@/db/schema/roles";

import type { PermissionResourceKey } from "./permissions/catalog";
import { grantKey } from "./permissions/catalog";

export interface MemberPermissions {
  memberId: string;
  grants: Set<string>;
  leadProjectIds: string[];
}

export const getMemberPermissions = cache(
  async (memberId: string): Promise<MemberPermissions> => {
    const [grantRows, teamLeadProjectRows, projectLeadRows] = await Promise.all(
      [
        db
          .select({
            resource: permissionGrant.resource,
            action: permissionGrant.action,
          })
          .from(roleAssignment)
          .innerJoin(
            roleDefinition,
            eq(roleAssignment.roleDefinitionId, roleDefinition.id),
          )
          .innerJoin(
            roleDefinitionPermissionGroup,
            eq(
              roleDefinitionPermissionGroup.roleDefinitionId,
              roleDefinition.id,
            ),
          )
          .innerJoin(
            permissionGroup,
            eq(
              permissionGroup.id,
              roleDefinitionPermissionGroup.permissionGroupId,
            ),
          )
          .innerJoin(
            permissionGrant,
            eq(permissionGrant.permissionGroupId, permissionGroup.id),
          )
          .where(
            and(
              eq(roleAssignment.memberId, memberId),
              isNull(roleAssignment.endedAt),
              isNull(roleAssignment.projectId),
              or(
                sql`${roleDefinition.scope} <> 'board'`,
                sql`${roleAssignment.boardTermId} = (SELECT ${boardSettings.activeBoardTermId} FROM ${boardSettings} WHERE ${boardSettings.id} = 'singleton')`,
              ),
            ),
          ),
        db
          .select({ projectId: project.id })
          .from(teamMember)
          .innerJoin(team, eq(teamMember.teamId, team.id))
          .innerJoin(project, eq(team.projectId, project.id))
          .innerJoin(
            roleDefinition,
            eq(teamMember.roleDefinitionId, roleDefinition.id),
          )
          .innerJoin(
            roleDefinitionPermissionGroup,
            eq(
              roleDefinitionPermissionGroup.roleDefinitionId,
              roleDefinition.id,
            ),
          )
          .innerJoin(
            permissionGroup,
            eq(
              permissionGroup.id,
              roleDefinitionPermissionGroup.permissionGroupId,
            ),
          )
          .innerJoin(
            permissionGrant,
            and(
              eq(permissionGrant.permissionGroupId, permissionGroup.id),
              eq(permissionGrant.resource, "project_team"),
              eq(permissionGrant.action, "lead"),
            ),
          )
          .where(
            and(eq(teamMember.memberId, memberId), isNull(teamMember.leftAt)),
          ),
        db
          .select({ projectId: roleAssignment.projectId })
          .from(roleAssignment)
          .innerJoin(
            roleDefinition,
            eq(roleAssignment.roleDefinitionId, roleDefinition.id),
          )
          .innerJoin(
            roleDefinitionPermissionGroup,
            eq(
              roleDefinitionPermissionGroup.roleDefinitionId,
              roleDefinition.id,
            ),
          )
          .innerJoin(
            permissionGroup,
            eq(
              permissionGroup.id,
              roleDefinitionPermissionGroup.permissionGroupId,
            ),
          )
          .innerJoin(
            permissionGrant,
            and(
              eq(permissionGrant.permissionGroupId, permissionGroup.id),
              eq(permissionGrant.resource, "project_team"),
              eq(permissionGrant.action, "lead"),
            ),
          )
          .where(
            and(
              eq(roleAssignment.memberId, memberId),
              eq(roleDefinition.scope, "project"),
              isNull(roleAssignment.endedAt),
              sql`${roleAssignment.projectId} IS NOT NULL`,
            ),
          ),
      ],
    );

    const grants = new Set(
      grantRows.map((row) => grantKey(row.resource, row.action)),
    );
    const leadProjectIds = [
      ...new Set([
        ...teamLeadProjectRows.map((row) => row.projectId),
        ...projectLeadRows.flatMap((row) =>
          row.projectId === null ? [] : [row.projectId],
        ),
      ]),
    ];

    return { memberId, grants, leadProjectIds };
  },
);

/** Generic check against the permission catalog — see src/lib/permissions/catalog.ts. */
export function can(
  permissions: MemberPermissions,
  resource: PermissionResourceKey,
  action: string,
): boolean {
  return permissions.grants.has(grantKey(resource, action));
}

/**
 * Throws unless the member holds the grant. For logic shared by server
 * actions and tests, where the caller has already resolved the session.
 */
export async function assertCan(
  memberId: string | null,
  resource: PermissionResourceKey,
  action: string,
  deniedMessage: string,
): Promise<void> {
  if (memberId === null) {
    throw new Error("Unauthorized");
  }
  const permissions = await getMemberPermissions(memberId);
  if (!can(permissions, resource, action)) {
    throw new Error(deniedMessage);
  }
}

/** Board (or anyone with projects:write) manages every project; a project's own leads manage only that one. */
export function canManageProject(
  permissions: MemberPermissions,
  projectId: string,
): boolean {
  return (
    can(permissions, "projects", "write") ||
    permissions.leadProjectIds.includes(projectId)
  );
}

/** Every member may edit their own socials and study data, regardless of role. */
export function canEditOwnProfile(
  permissions: MemberPermissions,
  targetMemberId: string,
): boolean {
  return permissions.memberId === targetMemberId;
}

/** Filter nav items (or any items with `requiredGrant`) to only those the user can access. */
export function filterNavItems<
  T extends {
    requiredGrant?: { resource: PermissionResourceKey; action: string };
    orGrant?: { resource: PermissionResourceKey; action: string };
  },
>(permissions: MemberPermissions | null, items: readonly T[]): T[] {
  return items.filter((item) => {
    if (item.requiredGrant === undefined) {
      return true;
    }
    if (permissions === null) {
      return false;
    }
    return [item.requiredGrant, item.orGrant].some(
      (grant) =>
        grant !== undefined && can(permissions, grant.resource, grant.action),
    );
  });
}
