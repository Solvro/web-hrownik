"use server";

import { and, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";

import type { Transaction } from "@/db";
import { db } from "@/db";
import { externalAccount } from "@/db/schema/access";
import { member } from "@/db/schema/members";
import type { AccessApprovals, AccessPreview } from "@/lib/access/operations";
import {
  commitWithAccessChanges,
  previewAccessChanges,
} from "@/lib/access/operations";
import { resolveGithubAccount } from "@/lib/access/providers/github-identity";
import { recordGithubLoginCheck } from "@/lib/access/providers/github-missing-logins";
import type { CommittedWithRedirect } from "@/lib/access/redirect";
import { redirectUnlessResultsMatter } from "@/lib/access/redirect";
import { getCurrentMember } from "@/lib/current-member";
import { isGithubConfigured } from "@/lib/integrations/github";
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
import { createMemberRecord } from "@/lib/members/create-member";
import { assertDiscordHintEditable } from "@/lib/members/discord-hint";
import { resolveMemberRoleAssignments } from "@/lib/members/role-assignments";
import {
  deleteMemberRecord,
  updateMemberRecord,
} from "@/lib/members/update-member";
import { runOnboardingAutomations } from "@/lib/onboarding";
import {
  can,
  canEditOwnProfile,
  getMemberPermissions,
} from "@/lib/permissions";
import { accessApprovalsSchema } from "@/lib/schemas/access";
import type { RecruitmentCommitInput } from "@/lib/schemas/member-import";
import { memberFormSchema, memberSelfEditSchema } from "@/lib/schemas/members";
import type {
  MemberFormValues,
  MemberImportCommitInput,
} from "@/lib/schemas/members";
import { emptyToNull } from "@/lib/utils";

async function requireMembersWrite(deniedMessage: string) {
  const currentMember = await getCurrentMember();
  if (currentMember === null) {
    throw new Error("Unauthorized");
  }
  const permissions = await getMemberPermissions(currentMember.id);
  if (!can(permissions, "members", "write")) {
    throw new Error(deniedMessage);
  }
  return permissions;
}

async function prepareCreateMember(input: MemberFormValues) {
  const permissions = await requireMembersWrite(
    "Tylko zarząd może dodawać nowych członków.",
  );
  const values = memberFormSchema.parse(input);
  const roleAssignments = await resolveMemberRoleAssignments(
    db,
    values.roleAssignments,
  );
  // Resolved up front: the mutation runs in a transaction (twice, for the preview).
  const { account: githubAccount, unavailable: githubUnavailable } =
    await resolveGithubAccount(values.githubUsername ?? null);
  const mutate = async (tx: Transaction) =>
    createMemberRecord(tx, {
      githubAccount,
      values: {
        fullName: values.fullName,
        parentId: emptyToNull(values.parentId),
        githubUsername: emptyToNull(values.githubUsername),
        discordHandleHint: emptyToNull(values.discordHandleHint),
        facebookUrl: emptyToNull(values.facebookUrl),
        linkedinUrl: emptyToNull(values.linkedinUrl),
        instagramUrl: emptyToNull(values.instagramUrl),
        websiteUrl: emptyToNull(values.websiteUrl),
        photoUrl: emptyToNull(values.photoUrl),
        studentIndex: emptyToNull(values.studentIndex),
        studyDepartment: emptyToNull(values.studyDepartment),
        studyField: emptyToNull(values.studyField),
        studyYear: emptyToNull(values.studyYear),
        bio: emptyToNull(values.bio),
        status: values.status,
      },
      hrNotes: emptyToNull(values.hrNotes),
      emails: values.emails,
      roleAssignments,
    });
  return {
    permissions,
    values,
    mutate,
    githubUnavailable,
    githubAccount,
    createdMemberIds: (created: { id: string }) => [created.id],
  };
}

/** Platform changes of adding the member, shown before saving. */
export async function previewCreateMember(
  input: MemberFormValues,
): Promise<AccessPreview> {
  const { permissions, mutate, createdMemberIds, githubUnavailable } =
    await prepareCreateMember(input);
  const preview = await previewAccessChanges(mutate, {
    createdMemberIds,
    permissions,
  });
  return githubUnavailable
    ? {
        ...preview,
        notes: [
          "Nie udało się sprawdzić konta GitHub, więc nie wyślemy jeszcze zaproszenia.",
        ],
      }
    : preview;
}

export async function createMember(
  input: MemberFormValues,
  approved: AccessApprovals = {},
) {
  const {
    permissions,
    values,
    mutate,
    createdMemberIds,
    githubAccount,
    githubUnavailable,
  } = await prepareCreateMember(input);
  const { result: created, executions } = await commitWithAccessChanges(
    mutate,
    {
      createdMemberIds,
      permissions,
      approved: accessApprovalsSchema.parse(approved),
      origin: "member.create",
    },
  );

  const githubLogin = emptyToNull(values.githubUsername);
  // Without GitHub configured nothing was asked, so "no account" means nothing.
  if (githubLogin !== null && !githubUnavailable && isGithubConfigured()) {
    // Keeps the "login doesn't exist" mark fresh until the next full scan.
    try {
      await recordGithubLoginCheck(db, githubLogin, githubAccount !== null);
    } catch (error) {
      console.warn("Could not record the GitHub login check", error);
    }
  }

  await runOnboardingAutomations();

  revalidatePath(`/members/${created.id}`);
  revalidatePath("/members");

  return { id: created.id, executions };
}

async function prepareUpdateMember(
  memberId: string,
  input: Partial<MemberFormValues>,
) {
  const currentMember = await getCurrentMember();
  if (currentMember === null) {
    throw new Error("Unauthorized");
  }
  const permissions = await getMemberPermissions(currentMember.id);
  const fullAccess = can(permissions, "members", "write");
  const isSelf = canEditOwnProfile(permissions, memberId);
  if (!fullAccess && !isSelf) {
    throw new Error("Brak uprawnień do edycji tego profilu.");
  }

  // Self edits validate only the fields a member can touch, so stale hidden
  // board values cannot block saving. The Discord and GitHub fields stay in so
  // that the explicit refusals below still explain why a change is rejected;
  // the mutation itself ignores every board-only field.
  const values: Partial<MemberFormValues> = fullAccess
    ? memberFormSchema.partial().parse(input)
    : memberSelfEditSchema
        .extend({
          discordHandleHint: memberFormSchema.shape.discordHandleHint,
          githubUsername: memberFormSchema.shape.githubUsername,
        })
        .partial()
        .parse(input);
  if (values.parentId !== undefined && values.parentId === memberId) {
    throw new Error("Członek nie może być swoim własnym rodzicem.");
  }
  if (values.discordHandleHint !== undefined) {
    const current = await db.query.member.findFirst({
      columns: { discordHandleHint: true },
      where: eq(member.id, memberId),
    });
    assertDiscordHintEditable({
      actorMemberId: currentMember.id,
      memberId,
      current: current?.discordHandleHint ?? null,
      next: emptyToNull(values.discordHandleHint),
    });
  }
  if (!fullAccess && values.githubUsername !== undefined) {
    // The login follows the linked account; only the board may change it.
    const current = await db.query.member.findFirst({
      columns: { githubUsername: true },
      where: eq(member.id, memberId),
    });
    if (
      emptyToNull(values.githubUsername) !== (current?.githubUsername ?? null)
    ) {
      throw new Error(
        "Loginu GitHub nie zmienisz ręcznie. Połącz konto GitHub na swoim profilu, a login uzupełni się sam.",
      );
    }
  }
  if (fullAccess && values.githubUsername !== undefined) {
    const next = emptyToNull(values.githubUsername);
    const linked = await db.query.externalAccount.findFirst({
      columns: { handle: true },
      where: and(
        eq(externalAccount.provider, "github"),
        eq(externalAccount.memberId, memberId),
      ),
    });
    if (
      linked !== undefined &&
      (linked.handle ?? "").toLowerCase() !== (next ?? "").trim().toLowerCase()
    ) {
      throw new Error(
        "To zmiana konta GitHub. Powiąż konto po loginie na stronie GitHub w ustawieniach HRownika, żeby zobaczyć zmiany dostępów.",
      );
    }
  }
  // fullName, status, bio, HR notes, emails and roles are board-only;
  // everything else (socials + study data) is self-editable per FEATURES.md.
  const roleAssignments =
    fullAccess && values.roleAssignments !== undefined
      ? await resolveMemberRoleAssignments(db, values.roleAssignments)
      : undefined;
  const mutate = async (tx: Transaction) =>
    updateMemberRecord(tx, { memberId, values, fullAccess, roleAssignments });
  return { permissions, mutate, memberIds: [memberId] };
}

/** Platform changes of a member edit (status, roles), shown before saving. */
export async function previewUpdateMember(
  memberId: string,
  input: Partial<MemberFormValues>,
): Promise<AccessPreview> {
  const { permissions, mutate, memberIds } = await prepareUpdateMember(
    memberId,
    input,
  );
  return previewAccessChanges(mutate, { memberIds, permissions });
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
    const { permissions, mutate, memberIds } = await prepareUpdateMember(
      memberId,
      input,
    );
    const { executions } = await commitWithAccessChanges(mutate, {
      memberIds,
      permissions,
      approved: accessApprovalsSchema.parse(approved),
      origin: "member.update",
    });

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

async function prepareDeleteMember(memberId: string) {
  const permissions = await requireMembersWrite(
    "Tylko zarząd może usuwać członków.",
  );
  const memberRow = await db.query.member.findFirst({
    where: eq(member.id, memberId),
  });
  if (memberRow === undefined) {
    throw new Error("Nie znaleziono członka.");
  }
  return {
    permissions,
    memberRow,
    mutate: async (tx: Transaction) => deleteMemberRecord(tx, memberId),
    memberIds: [memberId],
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
  const { permissions, mutate, memberIds } =
    await prepareDeleteMember(memberId);
  return previewAccessChanges(mutate, { memberIds, permissions });
}

export async function deleteMember(
  memberId: string,
  approved: AccessApprovals = {},
): Promise<CommittedWithRedirect> {
  const { permissions, mutate, memberIds } =
    await prepareDeleteMember(memberId);

  const { executions } = await commitWithAccessChanges(mutate, {
    memberIds,
    permissions,
    approved: accessApprovalsSchema.parse(approved),
    origin: "member.delete",
  });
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
