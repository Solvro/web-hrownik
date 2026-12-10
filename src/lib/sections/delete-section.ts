import { and, eq, isNull } from "drizzle-orm";

import type { DatabaseExecutor, Transaction } from "@/db";
import { roleAssignment } from "@/db/schema/roles";
import { section } from "@/db/schema/sections";
import { deleteRulesForSubject } from "@/lib/access/state";

/** Members whose expected access can depend on the section. */
export async function sectionMemberIds(
  executor: DatabaseExecutor,
  sectionId: string,
): Promise<string[]> {
  const rows = await executor
    .selectDistinct({ memberId: roleAssignment.memberId })
    .from(roleAssignment)
    .where(
      and(
        eq(roleAssignment.sectionId, sectionId),
        isNull(roleAssignment.endedAt),
      ),
    );
  return rows.map(({ memberId }) => memberId);
}

/** Deletes the section together with its access rules. */
export async function deleteSectionRecord(
  tx: Transaction,
  sectionId: string,
): Promise<void> {
  await deleteRulesForSubject(tx, "section", sectionId);
  await tx.delete(section).where(eq(section.id, sectionId));
}
