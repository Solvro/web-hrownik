import { eq } from "drizzle-orm";

import { db } from "@/db";
import { section } from "@/db/schema/sections";
import type { PreparedChange } from "@/lib/access/prepared-change";
import type { Actor } from "@/lib/actor";
import { OperationError } from "@/lib/operation-error";
import { can } from "@/lib/permissions";
import type { SectionFormValues } from "@/lib/schemas/sections";
import { sectionFormSchema } from "@/lib/schemas/sections";
import { emptyToNull } from "@/lib/utils";

import { deleteSectionRecord, sectionMemberIds } from "./delete-section";

function assertCanWriteSections(actor: Actor, deniedMessage: string) {
  if (!can(actor.permissions, "sections", "write")) {
    throw new OperationError("forbidden", deniedMessage);
  }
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

export async function prepareDeleteSection(
  actor: Actor,
  sectionId: string,
): Promise<PreparedChange<void>> {
  assertCanWriteSections(actor, "Tylko zarząd może usuwać sekcje.");
  return {
    actor,
    origin: "section.delete",
    memberIds: await sectionMemberIds(db, sectionId),
    mutate: async (tx) => deleteSectionRecord(tx, sectionId),
  };
}
