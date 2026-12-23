"use server";

import { revalidatePath } from "next/cache";

import type { DiscordLookupResult } from "@/lib/access/discord-lookup";
import { lookupDiscordAccounts } from "@/lib/access/discord-lookup";
import type { AccessApprovals, AccessPreview } from "@/lib/access/operations";
import { commitChange, previewChange } from "@/lib/access/prepared-change";
import type { CommittedWithRedirect } from "@/lib/access/redirect";
import { redirectUnlessResultsMatter } from "@/lib/access/redirect";
import { assertActorCan } from "@/lib/actor";
import { requireCurrentActor } from "@/lib/current-actor";
import { getCurrentMember } from "@/lib/current-member";
import { getUniversityInfoOptionsOrEmpty } from "@/lib/integrations/topwr";
import type {
  ImportAccessApprovals,
  ImportAccessPreviewRow,
} from "@/lib/member-import/access";
import type {
  LegacyImportPreviewResult,
  MemberImportSheetType,
} from "@/lib/member-import/legacy";
import {
  commitLegacyImport,
  previewLegacyImport,
  previewLegacyImportAccess,
} from "@/lib/member-import/legacy";
import type {
  RecruitmentAccessPreviewResult,
  RecruitmentAnalysisResult,
  RecruitmentCommitResult,
} from "@/lib/member-import/recruitment";
import {
  analyzeRecruitmentFile,
  commitRecruitmentRows,
  previewRecruitmentAccess,
} from "@/lib/member-import/recruitment";
import type { ImportSummary } from "@/lib/member-import/summary";
import {
  prepareBulkMemberStatus,
  prepareCreateMember,
  prepareDeleteMember,
  prepareUpdateMember,
} from "@/lib/members/operations";
import { can } from "@/lib/permissions";
import { accessApprovalsSchema } from "@/lib/schemas/access";
import type { RecruitmentCommitInput } from "@/lib/schemas/member-import";
import type {
  MemberBulkStatusInput,
  MemberFormValues,
  MemberImportCommitInput,
} from "@/lib/schemas/members";

/** Scanned Discord accounts matching what was typed in the add-member form. */
export async function findDiscordAccountsForNewMember(
  username: string,
  fullName: string,
): Promise<DiscordLookupResult & { canLink: boolean }> {
  const actor = await requireCurrentActor();
  assertActorCan(
    actor,
    "members",
    "write",
    "Tylko zarząd może dodawać nowych członków.",
  );
  const canLink = can(actor.permissions, "integrations", "write");
  if (!canLink && !can(actor.permissions, "integrations", "read")) {
    return { exact: null, candidates: [], canLink };
  }
  return {
    ...(await lookupDiscordAccounts(
      username.slice(0, 64),
      fullName.slice(0, 120),
    )),
    canLink,
  };
}

/** Platform changes of adding the member, shown before saving. */
export async function previewCreateMember(
  input: MemberFormValues,
): Promise<AccessPreview> {
  const actor = await requireCurrentActor();
  const { change } = await prepareCreateMember(actor, input);
  return previewChange(change);
}

export async function createMember(
  input: MemberFormValues,
  approved: AccessApprovals = {},
) {
  const actor = await requireCurrentActor();
  const { change, afterCommit } = await prepareCreateMember(actor, input);
  const { result: created, executions } = await commitChange(
    change,
    accessApprovalsSchema.parse(approved),
  );
  await afterCommit();

  revalidatePath(`/members/${created.id}`);
  revalidatePath("/members");

  return { id: created.id, executions };
}

/** Platform changes of a member edit (status, roles), shown before saving. */
export async function previewUpdateMember(
  memberId: string,
  input: Partial<MemberFormValues>,
): Promise<AccessPreview> {
  const actor = await requireCurrentActor();
  return previewChange(await prepareUpdateMember(actor, memberId, input));
}

export async function updateMember(
  memberId: string,
  input: Partial<MemberFormValues>,
  approved: AccessApprovals = {},
) {
  const startMs = Date.now();
  console.warn("[updateMember] start memberId=%s", memberId, {
    fieldCount: Object.keys(input).length,
    keys: Object.keys(input),
  });

  try {
    const actor = await requireCurrentActor();
    const { executions } = await commitChange(
      await prepareUpdateMember(actor, memberId, input),
      accessApprovalsSchema.parse(approved),
    );

    revalidatePath(`/members/${memberId}`);
    revalidatePath("/members");

    console.warn(
      "[updateMember] success memberId=%s duration=%dms",
      memberId,
      Date.now() - startMs,
    );
    return { executions };
  } catch (error) {
    console.error(
      "[updateMember] error memberId=%s duration=%dms",
      memberId,
      Date.now() - startMs,
      error,
    );
    throw error;
  }
}

/** Platform changes per person of a bulk status change, shown before saving. */
export async function previewBulkMemberStatus(
  input: MemberBulkStatusInput,
): Promise<AccessPreview> {
  const actor = await requireCurrentActor();
  return previewChange(prepareBulkMemberStatus(actor, input));
}

export async function updateBulkMemberStatus(
  input: MemberBulkStatusInput,
  approved: AccessApprovals = {},
) {
  const actor = await requireCurrentActor();
  const { result, executions } = await commitChange(
    prepareBulkMemberStatus(actor, input),
    accessApprovalsSchema.parse(approved),
  );

  for (const memberId of result.changedIds) {
    revalidatePath(`/members/${memberId}`);
  }
  revalidatePath("/members");

  return {
    changed: result.changedIds.length,
    unchanged: result.unchanged,
    executions,
  };
}

/**
 * What deleting the member removes on the platforms: every access of the
 * linked accounts, checked by default. Accounts left in place become
 * unknown accounts.
 */
export async function previewDeleteMember(
  memberId: string,
): Promise<AccessPreview> {
  const actor = await requireCurrentActor();
  return previewChange(await prepareDeleteMember(actor, memberId));
}

export async function deleteMember(
  memberId: string,
  approved: AccessApprovals = {},
): Promise<CommittedWithRedirect> {
  const actor = await requireCurrentActor();
  const { executions } = await commitChange(
    await prepareDeleteMember(actor, memberId),
    accessApprovalsSchema.parse(approved),
  );
  revalidatePath("/members");
  return redirectUnlessResultsMatter("/members", executions);
}

/** Legacy: preview of a historical member sheet (CSV/TSV) import. */
export async function previewLegacyMemberImport(
  sheetType: MemberImportSheetType,
  fileContents: string,
): Promise<LegacyImportPreviewResult> {
  const currentMember = await getCurrentMember();
  return previewLegacyImport({
    actorMemberId: currentMember?.id ?? null,
    sheetType,
    fileContents,
  });
}

/** Legacy: platform changes per reviewed row, shown before the import. */
export async function previewLegacyMemberImportAccess(
  rows: MemberImportCommitInput,
): Promise<ImportAccessPreviewRow[]> {
  const currentMember = await getCurrentMember();
  return previewLegacyImportAccess({
    actorMemberId: currentMember?.id ?? null,
    rows,
  });
}

/** Legacy: creates the reviewed rows of a historical member sheet import. */
export async function commitLegacyMemberImport(
  rows: MemberImportCommitInput,
  accessApprovals: ImportAccessApprovals = {},
): Promise<ImportSummary> {
  const currentMember = await getCurrentMember();
  const summary = await commitLegacyImport({
    actorMemberId: currentMember?.id ?? null,
    rows,
    accessApprovals,
  });
  revalidatePath("/members");
  return summary;
}

/**
 * Step 1–2 of the recruitment import: parse the uploaded Eventownik export
 * (FormData `file`, optional `mapping` override as JSON) into a column
 * mapping and editable preview rows. Nothing is written.
 */
export async function analyzeRecruitmentImport(
  formData: FormData,
): Promise<RecruitmentAnalysisResult> {
  const currentMember = await getCurrentMember();
  return analyzeRecruitmentFile({
    actorMemberId: currentMember?.id ?? null,
    file: formData.get("file"),
    mapping: formData.get("mapping") ?? undefined,
    university: await getUniversityInfoOptionsOrEmpty(),
  });
}

/** Platform changes per accepted person, shown before the import is confirmed. */
export async function previewRecruitmentImportAccess(
  input: RecruitmentCommitInput,
): Promise<RecruitmentAccessPreviewResult> {
  const currentMember = await getCurrentMember();
  return previewRecruitmentAccess({
    actorMemberId: currentMember?.id ?? null,
    input,
    university: await getUniversityInfoOptionsOrEmpty(),
  });
}

/** Final step of the recruitment import: create the reviewed rows. */
export async function commitRecruitmentImport(
  input: RecruitmentCommitInput,
  accessApprovals: ImportAccessApprovals = {},
): Promise<RecruitmentCommitResult> {
  const currentMember = await getCurrentMember();
  const result = await commitRecruitmentRows({
    actorMemberId: currentMember?.id ?? null,
    input,
    university: await getUniversityInfoOptionsOrEmpty(),
    accessApprovals,
  });
  if (result.ok && result.summary.created > 0) {
    revalidatePath("/members");
  }
  return result;
}
