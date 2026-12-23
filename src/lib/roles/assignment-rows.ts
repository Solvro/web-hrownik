import { eq, inArray } from "drizzle-orm";

import type { Transaction } from "@/db";
import { roleAssignment } from "@/db/schema/roles";
import { toOptionalFormDate } from "@/lib/form-dates";

type RoleRow = typeof roleAssignment.$inferSelect;
export type RoleRowValues = Omit<typeof roleAssignment.$inferInsert, "id">;

/** Who holds which role where, for matching form rows to stored ones. */
function holding(
  row: Pick<RoleRow, "memberId" | "roleDefinitionId"> & {
    boardTermId?: string | null;
    sectionId?: string | null;
    projectId?: string | null;
  },
): string {
  return JSON.stringify([
    row.memberId,
    row.roleDefinitionId,
    row.boardTermId ?? null,
    row.sectionId ?? null,
    row.projectId ?? null,
  ]);
}

function days(row: { startedAt?: Date | null; endedAt?: Date | null }): string {
  return JSON.stringify([
    toOptionalFormDate(row.startedAt ?? null),
    toOptionalFormDate(row.endedAt ?? null),
  ]);
}

/**
 * Makes the stored rows match a form that lists all of them. Rows that are
 * unchanged or only got new dates keep their IDs, so API clients holding
 * them can still use them; rows the form no longer lists are removed.
 */
export async function syncRoleAssignments(
  tx: Transaction,
  existing: readonly RoleRow[],
  next: readonly RoleRowValues[],
): Promise<void> {
  const unmatched = [...existing];
  const take = (wanted: RoleRowValues, sameDays: boolean) => {
    const index = unmatched.findIndex(
      (row) =>
        holding(row) === holding(wanted) &&
        (!sameDays || days(row) === days(wanted)),
    );
    return index === -1 ? undefined : unmatched.splice(index, 1)[0];
  };
  // Exact matches first, so a date edit doesn't take another row's ID.
  const pending = next.filter((wanted) => take(wanted, true) === undefined);
  const updates: { row: RoleRow; wanted: RoleRowValues }[] = [];
  const inserts: RoleRowValues[] = [];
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
    await tx.insert(roleAssignment).values(inserts);
  }
}
