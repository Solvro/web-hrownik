"use server";

import { revalidatePath } from "next/cache";

import { getAccessProvider } from "@/lib/access/providers/registry";
import { runAccessScan } from "@/lib/access/scan";
import { getCurrentMember } from "@/lib/current-member";
import {
  registerSharedDrive,
  unregisterSharedDrive,
} from "@/lib/google-drive/drives";
import { getMemberPermissions } from "@/lib/permissions";
import { accessIdSchema } from "@/lib/schemas/access";
import type { DriveFormValues } from "@/lib/schemas/google-drive";
import { driveFormSchema } from "@/lib/schemas/google-drive";

async function requirePermissions() {
  const currentMember = await getCurrentMember();
  if (currentMember === null) {
    throw new Error("Unauthorized");
  }
  return getMemberPermissions(currentMember.id);
}

export async function registerGoogleDrive(input: DriveFormValues) {
  const permissions = await requirePermissions();
  const { link } = driveFormSchema.parse(input);
  const { name } = await registerSharedDrive(permissions, link);
  // So that the new drive's members show up at once. A failed scan is shown
  // on the page and doesn't undo adding the drive.
  const provider = getAccessProvider("google_drive");
  if (provider !== null) {
    await runAccessScan(provider, {
      triggeredByMemberId: permissions.memberId,
    });
  }
  revalidatePath("/", "layout");
  return { name };
}

export async function unregisterGoogleDrive(targetRowId: string) {
  const permissions = await requirePermissions();
  await unregisterSharedDrive(permissions, accessIdSchema.parse(targetRowId));
  revalidatePath("/", "layout");
}
