import { and, eq, inArray, sql } from "drizzle-orm";

import type { Transaction } from "@/db";
import { externalAccount } from "@/db/schema/access";
import { member, memberEmail } from "@/db/schema/members";
import { roleAssignment } from "@/db/schema/roles";
import { syncLinkedGithubProfiles } from "@/lib/access/github-profile";
import { toOptionalFormDate } from "@/lib/form-dates";
import { reattributeActivityForMember } from "@/lib/integrations/github-activity";
import { setMemberHrNote } from "@/lib/member-hr-notes";
import { OperationError } from "@/lib/operation-error";
import {
  STALE_ROLES_MESSAGE,
  roleRowsVersion,
} from "@/lib/roles/assignment-version";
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
    const shown = existing.filter(
      (assignment) =>
        assignment.roleDefinition.scope !== "project" &&
        assignment.roleDefinition.scope !== "project_team",
    );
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
    await replaceRoleAssignments(tx, memberId, shown, roleAssignments);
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

type RoleRow = typeof roleAssignment.$inferSelect;

/** Where a role is held, for matching form rows to stored ones. */
function roleTarget(
  row: Pick<RoleRow, "roleDefinitionId"> & {
    boardTermId?: string | null;
    sectionId?: string | null;
  },
): string {
  return JSON.stringify([
    row.roleDefinitionId,
    row.boardTermId ?? null,
    row.sectionId ?? null,
  ]);
}

function roleDays(row: {
  startedAt?: Date | null;
  endedAt?: Date | null;
}): string {
  return JSON.stringify([
    toOptionalFormDate(row.startedAt ?? null),
    toOptionalFormDate(row.endedAt ?? null),
  ]);
}

/**
 * Makes the member's rows match the form, keeping the IDs of rows that are
 * unchanged or only got new dates, so clients holding them can still use them.
 * The form shows every role, so anything it doesn't list goes.
 */
async function replaceRoleAssignments(
  tx: Transaction,
  memberId: string,
  existing: readonly RoleRow[],
  next: readonly NewMemberRoleAssignment[],
): Promise<void> {
  const unmatched = [...existing];
  const take = (wanted: NewMemberRoleAssignment, sameDays: boolean) => {
    const index = unmatched.findIndex(
      (row) =>
        roleTarget(row) === roleTarget(wanted) &&
        (!sameDays || roleDays(row) === roleDays(wanted)),
    );
    return index === -1 ? undefined : unmatched.splice(index, 1)[0];
  };
  // Exact matches first, so a date edit doesn't take another row's ID.
  const pending = next.filter((wanted) => take(wanted, true) === undefined);
  const updates: { row: RoleRow; wanted: NewMemberRoleAssignment }[] = [];
  const inserts: NewMemberRoleAssignment[] = [];
  for (const wanted of pending) {
    const row = take(wanted, false);
    if (row === undefined) {
      inserts.push(wanted);
    } else {
      updates.push({ row, wanted });
    }
  }
  if (unmatched.length > 0) {
    await tx.delete(roleAssignment).where(
      inArray(
        roleAssignment.id,
        unmatched.map(({ id }) => id),
      ),
    );
  }
  for (const { row, wanted } of updates) {
    await tx
      .update(roleAssignment)
      .set({ startedAt: wanted.startedAt, endedAt: wanted.endedAt ?? null })
      .where(eq(roleAssignment.id, row.id));
  }
  if (inserts.length > 0) {
    await tx
      .insert(roleAssignment)
      .values(inserts.map((assignment) => ({ ...assignment, memberId })));
  }
}

/** Removes the member; linked platform accounts stay as unknown accounts. */
export async function deleteMemberRecord(
  tx: Transaction,
  memberId: string,
): Promise<void> {
  await tx.delete(member).where(eq(member.id, memberId));
}
