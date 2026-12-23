import { eq } from "drizzle-orm";

import type { Transaction } from "@/db";
import { roleAssignment } from "@/db/schema/roles";

export async function insertRoleAssignment(
  tx: Transaction,
  values: typeof roleAssignment.$inferInsert,
): Promise<void> {
  await tx.insert(roleAssignment).values(values);
}

export async function endRoleAssignmentRow(
  tx: Transaction,
  roleAssignmentId: string,
): Promise<void> {
  await tx
    .update(roleAssignment)
    .set({ endedAt: new Date() })
    .where(eq(roleAssignment.id, roleAssignmentId));
}
