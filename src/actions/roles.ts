"use server";

import { and, eq, isNull } from "drizzle-orm";
import { revalidatePath } from "next/cache";

import { teamMember } from "@/db/schema/projects";
import {
  roleAssignment,
  roleDefinition,
  roleDefinitionPermissionGroup,
} from "@/db/schema/roles";
import type { AccessApprovals, AccessPreview } from "@/lib/access/operations";
import { commitChange, previewChange } from "@/lib/access/prepared-change";
import { deleteRulesForSubject } from "@/lib/access/state";
import { requireCurrentActor } from "@/lib/current-actor";
import { publishedDataChanged } from "@/lib/publishing/triggers";
import { withRoleHierarchy } from "@/lib/roles/hierarchy";
import {
  assertCanWriteRoles,
  prepareAssignRole,
  prepareEndRoleAssignment,
} from "@/lib/roles/operations";
import { accessApprovalsSchema } from "@/lib/schemas/access";
import type {
  RoleAssignmentDraft,
  RoleDefinitionFormValues,
} from "@/lib/schemas/roles";
import { roleDefinitionFormSchema } from "@/lib/schemas/roles";

async function assertCanManageRoles() {
  const actor = await requireCurrentActor();
  assertCanWriteRoles(actor);
  return actor.permissions;
}

export async function previewAssignRole(
  memberId: string,
  input: RoleAssignmentDraft,
): Promise<AccessPreview> {
  const actor = await requireCurrentActor();
  return previewChange(await prepareAssignRole(actor, memberId, input));
}

export async function assignRole(
  memberId: string,
  input: RoleAssignmentDraft,
  approved: AccessApprovals = {},
) {
  const actor = await requireCurrentActor();
  const { executions } = await commitChange(
    await prepareAssignRole(actor, memberId, input),
    accessApprovalsSchema.parse(approved),
  );

  revalidatePath(`/members/${memberId}`);
  revalidatePath("/boards");
  return { executions };
}

export async function previewEndRoleAssignment(
  roleAssignmentId: string,
): Promise<AccessPreview> {
  const actor = await requireCurrentActor();
  return previewChange(await prepareEndRoleAssignment(actor, roleAssignmentId));
}

export async function endRoleAssignment(
  roleAssignmentId: string,
  approved: AccessApprovals = {},
) {
  const actor = await requireCurrentActor();
  const { result: assignment, executions } = await commitChange(
    await prepareEndRoleAssignment(actor, roleAssignmentId),
    accessApprovalsSchema.parse(approved),
  );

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

  // A renamed role is shown publicly under its new name.
  publishedDataChanged();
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
