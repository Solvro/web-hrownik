"use server";

import { and, eq, isNull } from "drizzle-orm";
import { revalidatePath } from "next/cache";

import type { Transaction } from "@/db";
import { db } from "@/db";
import { teamMember } from "@/db/schema/projects";
import {
  roleAssignment,
  roleDefinition,
  roleDefinitionPermissionGroup,
} from "@/db/schema/roles";
import type { AccessApprovals, AccessPreview } from "@/lib/access/operations";
import {
  commitWithAccessChanges,
  previewAccessChanges,
} from "@/lib/access/operations";
import { deleteRulesForSubject } from "@/lib/access/state";
import { getCurrentMember } from "@/lib/current-member";
import { parseFormDate } from "@/lib/members/role-assignments";
import { can, getMemberPermissions } from "@/lib/permissions";
import {
  endRoleAssignmentRow,
  insertRoleAssignment,
} from "@/lib/roles/assignments";
import { withRoleHierarchy } from "@/lib/roles/hierarchy";
import { accessApprovalsSchema } from "@/lib/schemas/access";
import type {
  RoleAssignmentDraft,
  RoleDefinitionFormValues,
} from "@/lib/schemas/roles";
import {
  roleAssignmentDraftSchema,
  roleDefinitionFormSchema,
} from "@/lib/schemas/roles";

async function assertCanManageRoles() {
  const currentMember = await getCurrentMember();
  if (currentMember === null) {
    throw new Error("Unauthorized");
  }
  const permissions = await getMemberPermissions(currentMember.id);
  if (!can(permissions, "roles", "write")) {
    throw new Error("Tylko zarząd może zarządzać rolami.");
  }
  return permissions;
}

async function prepareAssignRole(memberId: string, input: RoleAssignmentDraft) {
  const permissions = await assertCanManageRoles();
  const values = roleAssignmentDraftSchema.parse(input);

  const role = await db.query.roleDefinition.findFirst({
    where: eq(roleDefinition.id, values.roleDefinitionId),
  });
  if (role === undefined) {
    throw new Error("Nie znaleziono roli.");
  }
  if (
    role.scope === "section" &&
    (values.sectionId === undefined || values.sectionId === "")
  ) {
    throw new Error("Ta rola wymaga wskazania sekcji.");
  }
  if (
    role.scope === "board" &&
    (values.boardTermId === undefined || values.boardTermId === "")
  ) {
    throw new Error("Ta rola wymaga wskazania kadencji zarządu.");
  }
  if (role.scope === "project_team" || role.scope === "project") {
    throw new Error("Role projektowe są zarządzane przy projekcie.");
  }

  const mutate = async (tx: Transaction) =>
    insertRoleAssignment(tx, {
      memberId,
      roleDefinitionId: values.roleDefinitionId,
      boardTermId: role.scope === "board" ? values.boardTermId : null,
      sectionId: role.scope === "section" ? values.sectionId : null,
      projectId: null,
      startedAt: parseFormDate(values.startedAt) ?? new Date(),
      endedAt: parseFormDate(values.endedAt),
    });
  return { permissions, mutate, memberIds: [memberId] };
}

export async function previewAssignRole(
  memberId: string,
  input: RoleAssignmentDraft,
): Promise<AccessPreview> {
  const { permissions, mutate, memberIds } = await prepareAssignRole(
    memberId,
    input,
  );
  return previewAccessChanges(mutate, { memberIds, permissions });
}

export async function assignRole(
  memberId: string,
  input: RoleAssignmentDraft,
  approved: AccessApprovals = {},
) {
  const { permissions, mutate, memberIds } = await prepareAssignRole(
    memberId,
    input,
  );
  const { executions } = await commitWithAccessChanges(mutate, {
    memberIds,
    permissions,
    approved: accessApprovalsSchema.parse(approved),
    origin: "role.assign",
  });

  revalidatePath(`/members/${memberId}`);
  revalidatePath("/boards");
  return { executions };
}

async function prepareEndRoleAssignment(roleAssignmentId: string) {
  const permissions = await assertCanManageRoles();
  const assignment = await db.query.roleAssignment.findFirst({
    where: eq(roleAssignment.id, roleAssignmentId),
  });
  if (assignment === undefined) {
    throw new Error("Nie znaleziono przypisania roli.");
  }
  return {
    permissions,
    assignment,
    mutate: async (tx: Transaction) =>
      endRoleAssignmentRow(tx, roleAssignmentId),
    memberIds: [assignment.memberId],
  };
}

export async function previewEndRoleAssignment(
  roleAssignmentId: string,
): Promise<AccessPreview> {
  const { permissions, mutate, memberIds } =
    await prepareEndRoleAssignment(roleAssignmentId);
  return previewAccessChanges(mutate, { memberIds, permissions });
}

export async function endRoleAssignment(
  roleAssignmentId: string,
  approved: AccessApprovals = {},
) {
  const { permissions, assignment, mutate, memberIds } =
    await prepareEndRoleAssignment(roleAssignmentId);
  const { executions } = await commitWithAccessChanges(mutate, {
    memberIds,
    permissions,
    approved: accessApprovalsSchema.parse(approved),
    origin: "role.end",
  });

  revalidatePath(`/members/${assignment.memberId}`);
  return { executions };
}

export async function createRoleDefinition(input: RoleDefinitionFormValues) {
  const permissions = await assertCanManageRoles();
  const values = roleDefinitionFormSchema.parse(input);

  await withRoleHierarchy(permissions.memberId, async (tx) => {
    const [created] = await tx
      .insert(roleDefinition)
      .values({
        scope: values.scope,
        name: values.name,
      })
      .returning();

    if (values.permissionGroupIds.length > 0) {
      await tx.insert(roleDefinitionPermissionGroup).values(
        values.permissionGroupIds.map((permissionGroupId) => ({
          roleDefinitionId: created.id,
          permissionGroupId,
        })),
      );
    }
  });

  revalidatePath("/settings/roles");
}

export async function updateRoleDefinition(
  roleDefinitionId: string,
  input: RoleDefinitionFormValues,
) {
  const permissions = await assertCanManageRoles();
  const values = roleDefinitionFormSchema.parse(input);

  await withRoleHierarchy(permissions.memberId, async (tx) => {
    await tx
      .update(roleDefinition)
      .set({
        scope: values.scope,
        name: values.name,
      })
      .where(eq(roleDefinition.id, roleDefinitionId));

    await tx
      .delete(roleDefinitionPermissionGroup)
      .where(
        eq(roleDefinitionPermissionGroup.roleDefinitionId, roleDefinitionId),
      );
    if (values.permissionGroupIds.length > 0) {
      await tx.insert(roleDefinitionPermissionGroup).values(
        values.permissionGroupIds.map((permissionGroupId) => ({
          roleDefinitionId,
          permissionGroupId,
        })),
      );
    }
  });

  revalidatePath("/settings/roles");
}

export async function deleteRoleDefinition(roleDefinitionId: string) {
  const permissions = await assertCanManageRoles();

  await withRoleHierarchy(permissions.memberId, async (tx) => {
    const activeAssignments = await tx
      .select({ id: roleAssignment.id })
      .from(roleAssignment)
      .where(
        and(
          eq(roleAssignment.roleDefinitionId, roleDefinitionId),
          isNull(roleAssignment.endedAt),
        ),
      )
      .limit(1);
    if (activeAssignments.length > 0) {
      throw new Error(
        "Nie można usunąć roli, która jest aktywnie przypisana do członka.",
      );
    }

    const activeTeamMembers = await tx
      .select({ id: teamMember.id })
      .from(teamMember)
      .where(
        and(
          eq(teamMember.roleDefinitionId, roleDefinitionId),
          isNull(teamMember.leftAt),
        ),
      )
      .limit(1);
    if (activeTeamMembers.length > 0) {
      throw new Error(
        "Nie można usunąć roli, która jest aktywnie przypisana w zespole projektowym.",
      );
    }

    await tx
      .delete(roleDefinitionPermissionGroup)
      .where(
        eq(roleDefinitionPermissionGroup.roleDefinitionId, roleDefinitionId),
      );
    await tx
      .delete(roleDefinition)
      .where(eq(roleDefinition.id, roleDefinitionId));
    // Nobody holds the role any more, so its access rules only need to go.
    await deleteRulesForSubject(tx, "role_definition", roleDefinitionId);
  });

  revalidatePath("/settings/roles");
}
