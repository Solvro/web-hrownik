import { asc, eq, isNull } from "drizzle-orm";
import * as z from "zod";

import { db } from "@/db";
import { roleAssignment } from "@/db/schema/roles";
import { section } from "@/db/schema/sections";
import { idInput } from "@/lib/api/commands/input";
import { toFormDate, toOptionalFormDate } from "@/lib/members/role-assignments";
import { OperationError } from "@/lib/operation-error";

import type { Reader } from "./shared";

export const getSectionInputSchema = z.strictObject({
  sectionId: idInput("ID sekcji."),
  includeEnded: z
    .boolean()
    .default(false)
    .meta({ description: "Dołącz także zakończone role." }),
});

/** Section membership is a section-scoped role, not the `member_section` table. */
export async function getSection(
  _reader: Reader,
  { sectionId, includeEnded }: z.infer<typeof getSectionInputSchema>,
) {
  const row = await db.query.section.findFirst({
    columns: { id: true, name: true, description: true },
    where: eq(section.id, sectionId),
    with: {
      roleAssignments: {
        columns: { id: true, startedAt: true, endedAt: true },
        where: includeEnded ? undefined : isNull(roleAssignment.endedAt),
        orderBy: asc(roleAssignment.startedAt),
        with: {
          member: { columns: { id: true, fullName: true, status: true } },
          roleDefinition: { columns: { id: true, name: true } },
        },
      },
    },
  });
  if (row === undefined) {
    throw new OperationError("not_found", "Nie znaleziono sekcji.");
  }
  const { roleAssignments, ...fields } = row;
  return {
    ...fields,
    roleAssignments: roleAssignments.map((assignment) => ({
      roleAssignmentId: assignment.id,
      member: assignment.member,
      role: assignment.roleDefinition,
      startedAt: toFormDate(assignment.startedAt),
      endedAt: toOptionalFormDate(assignment.endedAt),
    })),
  };
}
