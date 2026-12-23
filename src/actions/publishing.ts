"use server";

import { revalidatePath } from "next/cache";

import { requireCurrentActor } from "@/lib/current-actor";
import {
  previewOrgProfile,
  publishOrgProfile,
} from "@/lib/publishing/org-profile";
import {
  previewReadme,
  publishReadme,
  setReadmeAutoUpdate,
} from "@/lib/publishing/readme";
import {
  fingerprintSchema,
  orgProfileKeySchema,
  readmeAutoUpdateSchema,
} from "@/lib/schemas/publishing";

const PROJECT_PAGE = "/(app)/projects/[id]";
const PUBLISHING_PAGE = "/settings/github/publishing";

export async function previewReadmePublication(projectRepositoryId: string) {
  const actor = await requireCurrentActor();
  return previewReadme(actor, projectRepositoryId);
}

export async function publishReadmeSection(
  projectRepositoryId: string,
  fingerprint: string,
) {
  const actor = await requireCurrentActor();
  try {
    return await publishReadme(
      actor,
      projectRepositoryId,
      fingerprintSchema.parse(fingerprint),
    );
  } finally {
    // A failure is recorded too.
    revalidatePath(PROJECT_PAGE, "page");
  }
}

export async function setProjectReadmeAutoUpdate(
  projectId: string,
  enabled: boolean,
) {
  const actor = await requireCurrentActor();
  await setReadmeAutoUpdate(
    actor,
    projectId,
    readmeAutoUpdateSchema.parse(enabled),
  );
  revalidatePath(PROJECT_PAGE, "page");
}

export async function previewOrgPublication(key: string) {
  const actor = await requireCurrentActor();
  return previewOrgProfile(actor, orgProfileKeySchema.parse(key));
}

export async function publishOrgPublication(key: string, fingerprint: string) {
  const actor = await requireCurrentActor();
  try {
    return await publishOrgProfile(
      actor,
      orgProfileKeySchema.parse(key),
      fingerprintSchema.parse(fingerprint),
    );
  } finally {
    revalidatePath(PUBLISHING_PAGE);
  }
}
