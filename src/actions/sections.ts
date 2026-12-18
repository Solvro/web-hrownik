"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import type { AccessApprovals, AccessPreview } from "@/lib/access/operations";
import { commitChange, previewChange } from "@/lib/access/prepared-change";
import type { CommittedWithRedirect } from "@/lib/access/redirect";
import { redirectUnlessResultsMatter } from "@/lib/access/redirect";
import { requireCurrentActor } from "@/lib/current-actor";
import { accessApprovalsSchema } from "@/lib/schemas/access";
import type { SectionFormValues } from "@/lib/schemas/sections";
import {
  prepareCreateSection,
  prepareDeleteSection,
  prepareUpdateSection,
} from "@/lib/sections/operations";

export async function createSection(input: SectionFormValues) {
  const actor = await requireCurrentActor();
  await commitChange(prepareCreateSection(actor, input), {});
  revalidatePath("/sections");
}

export async function updateSection(
  sectionId: string,
  input: SectionFormValues,
) {
  const actor = await requireCurrentActor();
  await commitChange(prepareUpdateSection(actor, sectionId, input), {});

  revalidatePath("/sections");
  revalidatePath(`/sections/${sectionId}`);
  redirect(`/sections/${sectionId}`);
}

/** Access the section's members lose when it's deleted. */
export async function previewDeleteSection(
  sectionId: string,
): Promise<AccessPreview> {
  const actor = await requireCurrentActor();
  return previewChange(await prepareDeleteSection(actor, sectionId));
}

export async function deleteSection(
  sectionId: string,
  approved: AccessApprovals = {},
): Promise<CommittedWithRedirect> {
  const actor = await requireCurrentActor();
  const { executions } = await commitChange(
    await prepareDeleteSection(actor, sectionId),
    accessApprovalsSchema.parse(approved),
  );

  revalidatePath("/sections");
  return redirectUnlessResultsMatter("/sections", executions);
}
