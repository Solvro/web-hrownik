import type { BudgetAccess } from "./access";
import { entryRights } from "./rules";
import type { BudgetEntryStatus } from "./rules";

/** Rows of a list with what the viewer may do to each. */
export function withRights<
  T extends { status: BudgetEntryStatus; approvedAt: Date | null },
>(
  rows: T[],
  access: BudgetAccess,
): (T & { canEdit: boolean; canDelete: boolean })[] {
  return rows.map((row) => {
    const rights = entryRights(access, row.status, row.approvedAt !== null);
    return { ...row, canEdit: rights.canEdit, canDelete: rights.canDelete };
  });
}
