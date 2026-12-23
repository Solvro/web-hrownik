"use server";

import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import type { Transaction } from "@/db";
import { db } from "@/db";
import { section } from "@/db/schema/sections";
import type { AccessApprovals, AccessPreview } from "@/lib/access/operations";
import {
  commitWithAccessChanges,
  previewAccessChanges,
} from "@/lib/access/operations";
import type { CommittedWithRedirect } from "@/lib/access/redirect";
import { redirectUnlessResultsMatter } from "@/lib/access/redirect";
import { getCurrentMember } from "@/lib/current-member";
import { can, getMemberPermissions } from "@/lib/permissions";
import { accessApprovalsSchema } from "@/lib/schemas/access";
import { sectionFormSchema } from "@/lib/schemas/sections";
import type { SectionFormValues } from "@/lib/schemas/sections";
import {
  deleteSectionRecord,
  sectionMemberIds,
} from "@/lib/sections/delete-section";

export async function createSection(input: SectionFormValues) {
  const currentMember = await getCurrentMember();
  if (currentMember === null) {
    throw new Error("Unauthorized");
  }
  const permissions = await getMemberPermissions(currentMember.id);
  if (!can(permissions, "sections", "write")) {
    throw new Error("Tylko zarząd może tworzyć sekcje.");
  }

  const values = sectionFormSchema.parse(input);

  await db.insert(section).values({
    name: values.name,
    description:
      values.description === undefined || values.description === ""
        ? null
        : values.description,
  });

  revalidatePath("/sections");
}

export async function updateSection(
  sectionId: string,
  input: SectionFormValues,
) {
  const currentMember = await getCurrentMember();
  if (currentMember === null) {
    throw new Error("Unauthorized");
  }
  const permissions = await getMemberPermissions(currentMember.id);
  if (!can(permissions, "sections", "write")) {
    throw new Error("Tylko zarząd może edytować sekcje.");
  }

  const values = sectionFormSchema.parse(input);

  await db
    .update(section)
    .set({
      name: values.name,
      description:
        values.description === undefined || values.description === ""
          ? null
          : values.description,
    })
    .where(eq(section.id, sectionId));

  revalidatePath("/sections");
  revalidatePath(`/sections/${sectionId}`);
  redirect(`/sections/${sectionId}`);
}

async function prepareDeleteSection(sectionId: string) {
  const currentMember = await getCurrentMember();
  if (currentMember === null) {
    throw new Error("Unauthorized");
  }
  const permissions = await getMemberPermissions(currentMember.id);
  if (!can(permissions, "sections", "write")) {
    throw new Error("Tylko zarząd może usuwać sekcje.");
  }
  return {
    permissions,
    memberIds: await sectionMemberIds(db, sectionId),
    mutate: async (tx: Transaction) => deleteSectionRecord(tx, sectionId),
  };
}

/** Access the section's members lose when it's deleted. */
export async function previewDeleteSection(
  sectionId: string,
): Promise<AccessPreview> {
  const { permissions, memberIds, mutate } =
    await prepareDeleteSection(sectionId);
  return previewAccessChanges(mutate, { memberIds, permissions });
}

export async function deleteSection(
  sectionId: string,
  approved: AccessApprovals = {},
): Promise<CommittedWithRedirect> {
  const { permissions, memberIds, mutate } =
    await prepareDeleteSection(sectionId);
  const { executions } = await commitWithAccessChanges(mutate, {
    memberIds,
    permissions,
    approved: accessApprovalsSchema.parse(approved),
    origin: "section.delete",
  });

  revalidatePath("/sections");
  return redirectUnlessResultsMatter("/sections", executions);
}
