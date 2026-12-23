import * as z from "zod";

import {
  missingRoleTarget,
  roleAssignmentDraftSchema,
} from "@/lib/schemas/roles";

export const emailSchema = z.object({
  email: z.email(),
  kind: z.enum(["login", "notification"]),
});

export const roleAssignmentFieldSchema = roleAssignmentDraftSchema;

export const studyYearOptions = [
  "I inżynierski",
  "II inżynierski",
  "III inżynierski",
  "IV inżynierski",
  "I magisterski",
  "II magisterski",
  "doktorat",
] as const;

export const memberStatusOptions = [
  "new",
  "active",
  "inactive",
  "honorary",
] as const;
export type MemberStatus = (typeof memberStatusOptions)[number];

export type EmailKind = z.infer<typeof emailSchema>["kind"];

/** Most people whose status changes in one go. */
export const MEMBER_BULK_LIMIT = 100;

export const memberBulkStatusFormSchema = z.object({
  status: z.enum(memberStatusOptions, "Wybierz status"),
});

export const memberBulkStatusSchema = memberBulkStatusFormSchema.extend({
  memberIds: z
    .array(z.string().trim().min(1))
    .min(1, "Zaznacz co najmniej jedną osobę")
    .max(
      MEMBER_BULK_LIMIT,
      `Możesz zmienić naraz najwyżej ${MEMBER_BULK_LIMIT} osób`,
    )
    .transform((ids) => [...new Set(ids)]),
});

export type MemberBulkStatusFormValues = z.infer<
  typeof memberBulkStatusFormSchema
>;
export type MemberBulkStatusInput = z.input<typeof memberBulkStatusSchema>;

export const memberFormSchema = z.object({
  fullName: z.string().trim().min(2, "Podaj imię i nazwisko").max(120),
  parentId: z.string().trim().optional().or(z.literal("")),
  githubUsername: z.string().trim().max(64).optional().or(z.literal("")),
  discordHandleHint: z.string().trim().max(32).optional().or(z.literal("")),
  facebookUrl: z.url().optional().or(z.literal("")),
  linkedinUrl: z.url().optional().or(z.literal("")),
  instagramUrl: z.url().optional().or(z.literal("")),
  websiteUrl: z.url().optional().or(z.literal("")),
  photoUrl: z.url().optional().or(z.literal("")),
  studentIndex: z.string().trim().max(32).optional().or(z.literal("")),
  studyDepartment: z.string().trim().max(160).optional().or(z.literal("")),
  studyField: z.string().trim().max(160).optional().or(z.literal("")),
  studyYear: z.enum(studyYearOptions).optional().or(z.literal("")),
  bio: z.string().trim().max(2000).optional().or(z.literal("")),
  hrNotes: z.string().trim().max(5000).optional().or(z.literal("")),
  status: z.enum(memberStatusOptions),
  /** Create form only: the scanned Discord account to link on save. */
  discordAccountId: z.string().trim().max(200).optional().or(z.literal("")),
  // No default: a partial update that omits it must not withdraw the consent.
  showOnWebsite: z.boolean().optional(),
  emails: z.array(emailSchema).min(1, "Podaj co najmniej jeden adres e-mail"),
  // Create-mode only: initial role assignments, and whether to skip
  // GitHub/Discord invites when adding a member who already has an account
  // (e.g. importing an existing member).
  roleAssignments: z.array(roleAssignmentFieldSchema),
  /** Edit form only: the roles it was opened with (`roleRowsVersion`). */
  roleAssignmentsVersion: z.string().trim().optional(),
  /** Edit form only: when the member was last changed as the form opened. */
  loadedUpdatedAt: z.string().trim().optional(),
});

/** Fields a member may change on their own profile. */
export const memberSelfEditSchema = memberFormSchema.pick({
  facebookUrl: true,
  linkedinUrl: true,
  instagramUrl: true,
  websiteUrl: true,
  photoUrl: true,
  studentIndex: true,
  studyDepartment: true,
  studyField: true,
  studyYear: true,
  showOnWebsite: true,
  // Not a profile field: lets the stale-form check cover self-edits too.
  loadedUpdatedAt: true,
});

export type MemberFormInput = z.input<typeof memberFormSchema>;
export type MemberFormValues = z.infer<typeof memberFormSchema>;
export type MemberSelfEditValues = z.infer<typeof memberSelfEditSchema>;

export const memberImportSheetTypeOptions = [
  "active",
  "new",
  "inactive",
  "honorary",
] as const;

export const memberImportFormSchema = z.object({
  sheetType: z.enum(memberImportSheetTypeOptions),
  file: z.instanceof(File, { message: "Wybierz plik" }),
});

export type MemberImportFormValues = z.infer<typeof memberImportFormSchema>;

/**
 * One editable row in the import preview/review table. Every field is a
 * plain trimmed string ("" for empty) rather than string|null, since these
 * are bound directly to controlled inputs in the review grid.
 */
export const memberImportRowSchema = z.object({
  rowNumber: z.number(),
  include: z.boolean(),
  fullName: z.string().trim().min(1, "Podaj imię i nazwisko"),
  status: z.enum(memberStatusOptions),
  email: z.string().trim(),
  emailKind: z.enum(["login", "notification"]),
  githubUsername: z.string().trim(),
  discordHandleHint: z.string().trim(),
  facebookUrl: z.string().trim(),
  studentIndex: z.string().trim(),
  studyDepartment: z.string().trim(),
  studyField: z.string().trim(),
  studyYear: z.string().trim(),
  joinedAt: z.string().trim(),
  sectionNames: z.array(z.string().trim()),
  // Explicit board choice; "" means "let the import try to auto-match
  // parentNameRaw against everyone in this batch/the database instead".
  parentId: z.string().trim(),
  parentNameRaw: z.string().trim(),
  noteLines: z.array(z.string().trim()),
});

export const memberImportCommitSchema = z.array(memberImportRowSchema);

export type MemberImportRowInput = z.infer<typeof memberImportRowSchema>;
export type MemberImportCommitInput = z.infer<typeof memberImportCommitSchema>;

/** One key per role and place, for spotting the same active role twice. */
export function activeRoleKey(role: {
  roleDefinitionId: string;
  boardTermId?: string;
  sectionId?: string;
  endedAt?: string;
}): string | null {
  return (role.endedAt ?? "") === ""
    ? JSON.stringify([
        role.roleDefinitionId,
        role.boardTermId ?? "",
        role.sectionId ?? "",
      ])
    : null;
}

/**
 * The member form knows each role's scope, so it can point at a missing
 * section or board term next to the field. Rows the member already had
 * without a section stay as they are.
 */
export function memberFormSchemaFor(
  scopeByRoleId: ReadonlyMap<string, string>,
  /** Rows per role the member already had without a section. */
  rolesWithoutSection: ReadonlyMap<string, number> = new Map(),
  /** Repeated roles the member already has; they don't block saving. */
  alreadyRepeated: ReadonlySet<string> = new Set(),
) {
  return memberFormSchema.superRefine((values, context) => {
    const seen = new Set<string>();
    for (const [index, role] of values.roleAssignments.entries()) {
      const key = activeRoleKey(role);
      if (key === null || role.roleDefinitionId === "") {
        continue;
      }
      if (seen.has(key) && !alreadyRepeated.has(key)) {
        context.addIssue({
          code: "custom",
          path: ["roleAssignments", index, "roleDefinitionId"],
          message: "Ta rola już jest na liście",
        });
      }
      seen.add(key);
    }
    // Rows the member already had without a section stay as they are, but
    // no more of them can be added.
    const allowance = new Map(rolesWithoutSection);
    for (const [index, role] of values.roleAssignments.entries()) {
      const missing = missingRoleTarget(
        scopeByRoleId.get(role.roleDefinitionId),
        role,
      );
      const left = allowance.get(role.roleDefinitionId) ?? 0;
      if (missing?.field === "sectionId" && left > 0) {
        allowance.set(role.roleDefinitionId, left - 1);
        continue;
      }
      if (missing !== null) {
        context.addIssue({
          code: "custom",
          path: ["roleAssignments", index, missing.field],
          message: missing.message,
        });
      }
    }
  });
}
