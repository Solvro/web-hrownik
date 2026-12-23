import * as z from "zod";

import {
  ASSIGNABLE_LEVELS,
  DISCORD_SNOWFLAKE,
  TARGET_KIND_PROVIDER,
  isAssignableLevel,
} from "@/lib/access/catalog";
import type {
  AccessExceptionKind,
  AccessProviderKey,
  AccessSubjectType,
  AccessTargetKind,
  OperationKind,
} from "@/lib/access/types";

import { memberStatusOptions } from "./members";

export const accessProviderOptions = [
  "discord",
  "github",
  "google_drive",
] as const satisfies readonly AccessProviderKey[];

export const accessSubjectTypeOptions = [
  "member_status",
  "section",
  "role_definition",
  "team",
  "project",
  "project_leads",
] as const satisfies readonly AccessSubjectType[];

export const accessTargetKindOptions = [
  "discord_guild",
  "discord_role",
  "github_org",
  "github_team",
  "github_repo",
  "drive",
] as const satisfies readonly AccessTargetKind[];

export const accessExceptionKindOptions = [
  "keep",
  "skip",
] as const satisfies readonly AccessExceptionKind[];

export const accessOperationKindOptions = [
  "invite",
  "cancel_invite",
  "add",
  "remove",
  "set_level",
  "remove_from_platform",
  "set_target_permission",
] as const satisfies readonly OperationKind[];

/** Ids passed to actions (rows, members, targets). */
export const accessIdSchema = z.string().trim().min(1).max(200);

const optionalTextSchema = z.string().trim().optional().or(z.literal(""));

export const accessRuleFormSchema = z
  .object({
    provider: z.enum(accessProviderOptions),
    subjectType: z.enum(accessSubjectTypeOptions),
    subjectId: optionalTextSchema,
    statuses: z.array(z.enum(memberStatusOptions)),
    targetKind: z.enum(accessTargetKindOptions),
    targetId: z.string().trim().min(1, "Wybierz cel"),
    targetLabel: z.string().trim().max(200),
    accessLevel: optionalTextSchema,
  })
  .superRefine((value, context) => {
    if (value.subjectType === "member_status") {
      if (value.statuses.length === 0) {
        context.addIssue({
          code: "custom",
          path: ["statuses"],
          message: "Wybierz co najmniej jeden status",
        });
      }
    } else if (value.subjectId === undefined || value.subjectId === "") {
      context.addIssue({
        code: "custom",
        path: ["subjectId"],
        message: "Wybierz, kogo dotyczy reguła",
      });
    }
    if (TARGET_KIND_PROVIDER[value.targetKind] !== value.provider) {
      context.addIssue({
        code: "custom",
        path: ["targetKind"],
        message: "Ten cel nie należy do wybranej platformy",
      });
    }
    const level =
      value.accessLevel === undefined || value.accessLevel === ""
        ? null
        : value.accessLevel;
    if (!isAssignableLevel(value.targetKind, level)) {
      context.addIssue({
        code: "custom",
        path: ["accessLevel"],
        message:
          ASSIGNABLE_LEVELS[value.targetKind] === undefined
            ? "Ten cel nie ma poziomów dostępu"
            : "Wybierz poziom dostępu",
      });
    }
  });

export type AccessRuleFormValues = z.infer<typeof accessRuleFormSchema>;

export const accessExceptionFormSchema = z
  .object({
    provider: z.enum(accessProviderOptions),
    externalAccountId: optionalTextSchema,
    memberId: optionalTextSchema,
    targetKind: z.enum(accessTargetKindOptions),
    targetId: z.string().trim().min(1, "Wybierz cel"),
    kind: z.enum(accessExceptionKindOptions),
    reason: z.string().trim().min(3, "Podaj powód wyjątku").max(500),
    expiresAt: z.iso.date().optional().or(z.literal("")),
  })
  .superRefine((value, context) => {
    const hasAccount =
      value.externalAccountId !== undefined && value.externalAccountId !== "";
    const hasMember = value.memberId !== undefined && value.memberId !== "";
    if (hasAccount === hasMember) {
      context.addIssue({
        code: "custom",
        path: ["memberId"],
        message: "Wskaż członka albo konto, którego dotyczy wyjątek",
      });
    }
    if (TARGET_KIND_PROVIDER[value.targetKind] !== value.provider) {
      context.addIssue({
        code: "custom",
        path: ["targetKind"],
        message: "Ten cel nie należy do wybranej platformy",
      });
    }
  });

export type AccessExceptionFormValues = z.infer<
  typeof accessExceptionFormSchema
>;

const repoPermissionOptions = [
  "pull",
  "triage",
  "push",
  "maintain",
  "admin",
] as const;

/** „Zostaw": a GitHub team keeps the repository permission it has. */
export const keepRepoPermissionSchema = z.object({
  teamId: accessIdSchema,
  repoId: accessIdSchema,
  // What the dialog showed; null means no access.
  actual: z.enum(repoPermissionOptions).nullable(),
  expected: z.enum(repoPermissionOptions).nullable(),
  reason: z.string().trim().min(3, "Podaj powód wyjątku").max(500),
});

export type KeepRepoPermissionValues = z.infer<typeof keepRepoPermissionSchema>;

export const ignoreExternalAccountSchema = z.object({
  reason: z.string().trim().min(2, "Podaj powód").max(200),
});

export type IgnoreExternalAccountValues = z.infer<
  typeof ignoreExternalAccountSchema
>;

/** Identifies a suggested operation the user chose to apply. */
export const operationIdentitySchema = z.object({
  provider: z.enum(accessProviderOptions),
  kind: z.enum(accessOperationKindOptions),
  targetKind: z.enum(accessTargetKindOptions),
  targetId: z.string().trim().min(1),
  accountId: z.string().trim().min(1).nullable(),
  memberId: z.string().trim().min(1).nullable(),
  level: z.string().trim().min(1).nullable().default(null),
  /** For target-to-target operations, e.g. the team getting repo access. */
  grantee: z
    .object({
      kind: z.enum(accessTargetKindOptions),
      id: z.string().trim().min(1),
    })
    .nullable()
    .default(null),
});

export type OperationIdentity = z.input<typeof operationIdentitySchema>;
export type ParsedOperationIdentity = z.infer<typeof operationIdentitySchema>;

export const applyAccessActionsSchema = z
  .array(operationIdentitySchema)
  .min(1, "Wybierz co najmniej jedną operację")
  .max(500);

/** „Zastosuj zmiany także na …" per platform, sent with a confirmed mutation. */
export const accessApprovalsSchema = z.partialRecord(
  z.enum(accessProviderOptions),
  z.object({ apply: z.boolean(), fingerprint: z.string().trim().min(1) }),
);

/** Shape of an account id per platform; Google uses e-mail addresses. */
const EXTERNAL_ID_FORMATS: Partial<
  Record<
    AccessProviderKey,
    { isValid: (externalId: string) => boolean; message: string }
  >
> = {
  discord: {
    isValid: (externalId) => DISCORD_SNOWFLAKE.test(externalId),
    message: "ID konta Discord składa się z 17–20 cyfr",
  },
  github: {
    // The API takes the id as a number, so it must survive the conversion.
    isValid: (externalId) =>
      /^[1-9]\d*$/.test(externalId) && Number.isSafeInteger(Number(externalId)),
    message: "ID konta GitHub musi być liczbą",
  },
  google_drive: {
    isValid: (externalId) => z.email().safeParse(externalId).success,
    message: "Podaj poprawny adres e-mail",
  },
};

/** Linking an account that isn't in the inventory yet (typed by the board). */
export const newExternalAccountSchema = z
  .object({
    provider: z.enum(accessProviderOptions),
    externalId: z.string().trim().min(1).max(200),
    handle: z.string().trim().max(200).nullable(),
    displayName: z.string().trim().max(200).nullable(),
  })
  // A Google account is its e-mail address, compared in lower case.
  .transform((value) =>
    value.provider === "google_drive"
      ? {
          ...value,
          externalId: value.externalId.toLowerCase(),
          handle: value.externalId.toLowerCase(),
        }
      : value,
  )
  .superRefine((value, context) => {
    const format = EXTERNAL_ID_FORMATS[value.provider];
    if (format !== undefined && !format.isValid(value.externalId)) {
      context.addIssue({
        code: "custom",
        path: ["externalId"],
        message: format.message,
      });
    }
  });

export type NewExternalAccount = z.infer<typeof newExternalAccountSchema>;

export const accountLinkInputSchema = z.union([
  z.object({ accountId: accessIdSchema }),
  z.object({ newAccount: newExternalAccountSchema }),
]);

export type AccountLinkInput = z.infer<typeof accountLinkInputSchema>;

export const bulkAccountLinkProviderSchema = z.enum(["discord", "github"]);
export type BulkAccountLinkProvider = z.infer<
  typeof bulkAccountLinkProviderSchema
>;

export const bulkAccountLinkFormSchema = z
  .object({
    links: z.array(
      z.object({
        accountId: accessIdSchema,
        memberId: z.union([accessIdSchema, z.literal("")]),
      }),
    ),
  })
  .superRefine(({ links }, context) => {
    const seen = new Set<string>();
    for (const [index, link] of links.entries()) {
      if (link.memberId === "") {
        continue;
      }
      if (seen.has(link.memberId)) {
        context.addIssue({
          code: "custom",
          path: ["links", index, "memberId"],
          message:
            "Ta osoba została wybrana przy więcej niż jednym koncie. Wybierz inne konto lub pomiń ten wiersz.",
        });
      }
      seen.add(link.memberId);
    }
  });

export type BulkAccountLinkFormValues = z.infer<
  typeof bulkAccountLinkFormSchema
>;

export const bulkAccountLinksSchema = bulkAccountLinkFormSchema
  .refine(
    ({ links }) =>
      links.filter(({ memberId }) => memberId !== "").length <= 500,
    "Wybierz najwyżej 500 powiązań jednocześnie",
  )
  .refine(
    ({ links }) => links.some(({ memberId }) => memberId !== ""),
    "Wybierz co najmniej jedno powiązanie",
  )
  .refine(
    ({ links }) =>
      new Set(links.map(({ accountId }) => accountId)).size === links.length,
    "To samo konto pojawia się na liście więcej niż raz",
  );
