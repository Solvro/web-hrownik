import { and, eq, sql } from "drizzle-orm";

import type { Transaction } from "@/db";
import { externalAccount } from "@/db/schema/access";
import { member, memberEmail } from "@/db/schema/members";
import { roleAssignment } from "@/db/schema/roles";
import { syncLinkedGithubProfiles } from "@/lib/access/github-profile";
import { reattributeActivityForMember } from "@/lib/integrations/github-activity";
import { setMemberHrNote } from "@/lib/member-hr-notes";
import { OperationError } from "@/lib/operation-error";
import { syncRoleAssignments } from "@/lib/roles/assignment-rows";
import {
  isMemberFormRole,
  roleRowsVersion,
} from "@/lib/roles/assignment-version";
import { STALE_ROLES_MESSAGE } from "@/lib/roles/messages";
import type { MemberFormValues } from "@/lib/schemas/members";
import { emptyToNull } from "@/lib/utils";

import type { NewMemberRoleAssignment } from "./create-member";

export interface UpdateMemberRecordInput {
  memberId: string;
  values: Partial<MemberFormValues>;
  /**
   * Board edit: name, status, bio, HR notes, e-mails and roles. Otherwise
   * only the self-editable fields (socials, study data) change.
   */
  fullAccess: boolean;
  /** Already validated with `resolveMemberRoleAssignments`. */
  roleAssignments?: NewMemberRoleAssignment[];
}

/**
 * Saves the member form. Database only, inside the caller's transaction,
 * so it can be previewed for access changes and committed with them.
 */
export async function updateMemberRecord(
  tx: Transaction,
  { memberId, values, fullAccess, roleAssignments }: UpdateMemberRecordInput,
): Promise<void> {
  // Match scan/link lock ordering (account before profile). Once a concurrent
  // rename commits, the following UPDATE reads the new handle in a fresh snapshot.
  await tx
    .select({ id: externalAccount.id })
    .from(externalAccount)
    .where(
      and(
        eq(externalAccount.memberId, memberId),
        eq(externalAccount.provider, "github"),
      ),
    )
    .for("update");
  await tx
    .update(member)
    .set({
      ...(fullAccess &&
        values.fullName !== undefined && { fullName: values.fullName }),
      ...(fullAccess &&
        values.parentId !== undefined && {
          parentId: emptyToNull(values.parentId),
        }),
      ...(fullAccess &&
        values.githubUsername !== undefined && {
          // Read the linked handle in the UPDATE itself: a scan can rename
          // the account after the form was validated.
          githubUsername: sql`coalesce((select ${externalAccount.handle} from ${externalAccount} where ${externalAccount.memberId} = ${member.id} and ${externalAccount.provider} = 'github'), ${emptyToNull(values.githubUsername)})`,
        }),
      ...(fullAccess &&
        values.discordHandleHint !== undefined && {
          discordHandleHint: emptyToNull(values.discordHandleHint),
        }),
      ...(values.facebookUrl !== undefined && {
        facebookUrl: emptyToNull(values.facebookUrl),
      }),
      ...(values.linkedinUrl !== undefined && {
        linkedinUrl: emptyToNull(values.linkedinUrl),
      }),
      ...(values.instagramUrl !== undefined && {
        instagramUrl: emptyToNull(values.instagramUrl),
      }),
      ...(values.websiteUrl !== undefined && {
        websiteUrl: emptyToNull(values.websiteUrl),
      }),
      ...(values.photoUrl !== undefined && {
        photoUrl: emptyToNull(values.photoUrl),
      }),
      ...(values.studentIndex !== undefined && {
        studentIndex: emptyToNull(values.studentIndex),
      }),
      ...(values.studyDepartment !== undefined && {
        studyDepartment: emptyToNull(values.studyDepartment),
      }),
      ...(values.studyField !== undefined && {
        studyField: emptyToNull(values.studyField),
      }),
      ...(values.studyYear !== undefined && {
        studyYear: emptyToNull(values.studyYear),
      }),
      ...(fullAccess &&
        values.bio !== undefined && { bio: emptyToNull(values.bio) }),
      ...(fullAccess &&
        values.status !== undefined && { status: values.status }),
      ...(values.showOnWebsite !== undefined && {
        showOnWebsite: values.showOnWebsite,
      }),
      updatedAt: new Date(),
    })
    .where(eq(member.id, memberId));

  if (fullAccess && values.hrNotes !== undefined) {
    await setMemberHrNote(memberId, emptyToNull(values.hrNotes), tx);
  }

  if (fullAccess && values.emails !== undefined) {
    await tx.delete(memberEmail).where(eq(memberEmail.memberId, memberId));
    if (values.emails.length > 0) {
      await tx.insert(memberEmail).values(
        values.emails.map((email) => ({
          memberId,
          email: email.email.toLowerCase(),
          kind: email.kind,
        })),
      );
    }
  }

  if (fullAccess && roleAssignments !== undefined) {
    // Project roles are managed with the project and stay untouched.
    const existing = await tx.query.roleAssignment.findMany({
      where: eq(roleAssignment.memberId, memberId),
      with: { roleDefinition: true },
    });
    const shown = existing.filter((assignment) => isMemberFormRole(assignment));
    if (
      values.roleAssignmentsVersion !== undefined &&
      values.roleAssignmentsVersion !== roleRowsVersion(shown)
    ) {
      throw new OperationError(
        "conflict",
        STALE_ROLES_MESSAGE,
        "roleAssignments",
      );
    }
    await syncRoleAssignments(
      tx,
      shown,
      roleAssignments.map((assignment) => ({ ...assignment, memberId })),
    );
  }

  // A first link may have committed while this edit waited for the profile
  // row. Reconcile from a fresh statement snapshot before completing the edit.
  const linked = await tx.query.externalAccount.findFirst({
    columns: { id: true },
    where: and(
      eq(externalAccount.memberId, memberId),
      eq(externalAccount.provider, "github"),
    ),
  });
  if (linked !== undefined) {
    await syncLinkedGithubProfiles(tx, [linked.id]);
  }
  const saved = await tx.query.member.findFirst({
    columns: { githubUsername: true },
    where: eq(member.id, memberId),
  });
  const githubUsername = saved?.githubUsername ?? null;
  if (githubUsername !== null) {
    await reattributeActivityForMember(memberId, githubUsername, tx);
  }
}

/** Removes the member; linked platform accounts stay as unknown accounts. */
export async function deleteMemberRecord(
  tx: Transaction,
  memberId: string,
): Promise<void> {
  await tx.delete(member).where(eq(member.id, memberId));
}
