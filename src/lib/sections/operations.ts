import { and, eq, isNull } from "drizzle-orm";

import type { Transaction } from "@/db";
import { db } from "@/db";
import { roleAssignment } from "@/db/schema/roles";
import { section } from "@/db/schema/sections";
import type { PreparedChange } from "@/lib/access/prepared-change";
import type { Actor } from "@/lib/actor";
import { assertActorCan } from "@/lib/actor";
import { OperationError } from "@/lib/operation-error";
import { isHigherMember, snapshot } from "@/lib/roles/hierarchy";
import { HIGHER_SECTION_MEMBER_DENIED } from "@/lib/roles/messages";
import type { SectionFormValues } from "@/lib/schemas/sections";
import { sectionFormSchema } from "@/lib/schemas/sections";
import { emptyToNull } from "@/lib/utils";

import { deleteSectionRecord, sectionMemberIds } from "./delete-section";

function assertCanWriteSections(actor: Actor, deniedMessage: string) {
  assertActorCan(actor, "sections", "write", deniedMessage);
}

export function prepareCreateSection(
  actor: Actor,
  input: SectionFormValues,
): PreparedChange<typeof section.$inferSelect> {
  assertCanWriteSections(actor, "Tylko zarząd może tworzyć sekcje.");
  const values = sectionFormSchema.parse(input);
  return {
    actor,
    origin: "section.create",
    mutate: async (tx) => {
      const [created] = await tx
        .insert(section)
        .values({
          name: values.name,
          description: emptyToNull(values.description),
        })
        .returning();
      return created;
    },
  };
}

/** Changes only the given fields. */
export function prepareUpdateSection(
  actor: Actor,
  sectionId: string,
  input: Partial<SectionFormValues>,
): PreparedChange<typeof section.$inferSelect> {
  assertCanWriteSections(actor, "Tylko zarząd może edytować sekcje.");
  const values = sectionFormSchema.partial().parse(input);
  return {
    actor,
    origin: "section.update",
    mutate: async (tx) => {
      // drizzle skips undefined values.
      const updated = await tx
        .update(section)
        .set({
          name: values.name,
          description:
            values.description === undefined
              ? undefined
              : emptyToNull(values.description),
        })
        .where(eq(section.id, sectionId))
        .returning();
      if (updated.length === 0) {
        throw new OperationError("not_found", "Nie znaleziono sekcji.");
      }
      return updated[0];
    },
  };
}

/** Deleting a section ends its roles, so it takes what ending them would. */
async function assertNoHigherRoleHolder(
  tx: Transaction,
  actor: Actor,
  sectionId: string,
) {
  const holders = await tx.query.roleAssignment.findMany({
    columns: { memberId: true },
    where: and(
      eq(roleAssignment.sectionId, sectionId),
      isNull(roleAssignment.endedAt),
    ),
  });
  const state = await snapshot(tx);
  if (
    holders.some(({ memberId }) =>
      isHigherMember(state, actor.permissions.memberId, memberId),
    )
  ) {
    throw new OperationError("forbidden", HIGHER_SECTION_MEMBER_DENIED);
  }
}

export async function prepareDeleteSection(
  actor: Actor,
  sectionId: string,
): Promise<PreparedChange<void>> {
  assertCanWriteSections(actor, "Tylko zarząd może usuwać sekcje.");
  return {
    actor,
    origin: "section.delete",
    memberIds: await sectionMemberIds(db, sectionId),
    mutate: async (tx) => {
      await assertNoHigherRoleHolder(tx, actor, sectionId);
      await deleteSectionRecord(tx, sectionId);
    },
  };
}
