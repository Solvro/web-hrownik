import * as z from "zod";

import {
  isFormDateRangeOrdered,
  optionalFormDateSchema,
} from "@/lib/schemas/dates";
import { newRepositorySchema } from "@/lib/schemas/repositories";

const projectRoleFormSchema = z
  .object({
    memberId: z.string().trim().min(1, "Wybierz osobę"),
    roleDefinitionId: z.string().trim().min(1, "Wybierz rolę"),
    startedAt: optionalFormDateSchema,
    endedAt: optionalFormDateSchema,
  })
  .refine((value) => isFormDateRangeOrdered(value.startedAt, value.endedAt), {
    error: "Data końca nie może być wcześniejsza niż data początku.",
    path: ["endedAt"],
  });

export const projectFormSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, "Podaj nazwę projektu, co najmniej 2 znaki")
    .max(160),
  slug: z
    .string()
    .trim()
    .min(2)
    .max(160)
    .regex(/^[a-z0-9-]+$/, "Tylko małe litery, cyfry i myślniki"),
  status: z.enum(["active", "completed", "suspended"]),
  startedAt: optionalFormDateSchema,
  visibility: z.enum(["internal", "public"]),
  productionUrl: z.url().optional().or(z.literal("")),
  driveFolderUrl: z.url().optional().or(z.literal("")),
  projectCardDriveUrl: z.url().optional().or(z.literal("")),
  reportDriveUrl: z.url().optional().or(z.literal("")),
  /** Node id of the GitHub Project; "" none, omitted leaves it as is. */
  githubProjectId: z.string().trim().max(200).optional(),
  leaderboardLimit: z.int().min(1).max(50),
  leaderboardIncludeExternal: z.boolean(),
  leaderboardIncludeBots: z.boolean(),
  /** Edit form only: also create the report task when completing. */
  createReportTask: z.boolean().optional(),
  repositoryIds: z.array(z.string().trim()),
  /** Create form only: also create this repository on GitHub. */
  newRepository: newRepositorySchema.optional(),
  projectRoles: z.array(projectRoleFormSchema),
  /** Edit form only: the roles it was opened with (`roleRowsVersion`). */
  projectRolesVersion: z.string().trim().optional(),
  /** Edit form only: when the project was last changed as the form opened. */
  loadedUpdatedAt: z.string().trim().optional(),
  /**
   * Read-only in the edit form (the stored end of a completed project, for
   * checking the start date); when creating, the end of a completed project.
   */
  endedAt: optionalFormDateSchema,
});

/** A completed project can't start after it ended. */
export const projectFormWithDatesSchema = projectFormSchema.superRefine(
  (values, context) => {
    if (
      values.status === "completed" &&
      (values.startedAt ?? "") !== "" &&
      (values.endedAt ?? "") !== "" &&
      (values.startedAt ?? "") > (values.endedAt ?? "")
    ) {
      context.addIssue({
        code: "custom",
        path: ["startedAt"],
        message: "Data rozpoczęcia nie może być późniejsza niż zakończenie",
      });
    }
  },
);

/** The project's own fields, without roles and repositories. */
export const projectDetailsSchema = projectFormSchema.omit({
  repositoryIds: true,
  newRepository: true,
  projectRoles: true,
  createReportTask: true,
});

export type ProjectDetailsValues = z.infer<typeof projectDetailsSchema>;

export type ProjectFormValues = z.infer<typeof projectFormSchema>;

/** The board's verdict on a submitted project report. */
export const reportReviewSchema = z
  .object({
    decision: z.enum(["accepted", "returned"]),
    comment: z.string().trim().max(2000),
  })
  .refine((value) => value.decision === "accepted" || value.comment !== "", {
    error: "Napisz, co trzeba poprawić",
    path: ["comment"],
  });

export type ReportReviewValues = z.infer<typeof reportReviewSchema>;

export const teamFormSchema = z.object({
  name: z.string().trim().min(1, "Podaj nazwę zespołu").max(160),
});

export type TeamFormInput = z.input<typeof teamFormSchema>;
export type TeamFormValues = z.infer<typeof teamFormSchema>;

export const addTeamMemberSchema = z.object({
  memberId: z.string().trim().min(1, "Wybierz członka"),
  roleDefinitionId: z.string().trim().min(1, "Wybierz rolę"),
  /** Today when omitted. */
  joinedAt: optionalFormDateSchema,
  /** For adding a past membership to the history. */
  leftAt: optionalFormDateSchema,
});

export type AddTeamMemberFormValues = z.infer<typeof addTeamMemberSchema>;

export const teamMemberFieldsSchema = z.object({
  roleDefinitionId: z.string().trim().min(1, "Wybierz rolę"),
  joinedAt: z.string().trim().pipe(z.iso.date()),
  leftAt: optionalFormDateSchema,
  /** App form only: the membership it was opened with (`membershipVersion`). */
  loadedVersion: z.string().trim().optional(),
});

export const teamMemberDetailsSchema = teamMemberFieldsSchema.refine(
  (value) => isFormDateRangeOrdered(value.joinedAt, value.leftAt),
  {
    error: "Data zakończenia nie może być wcześniejsza niż data dołączenia.",
    path: ["leftAt"],
  },
);

export type TeamMemberDetailsFormValues = z.input<
  typeof teamMemberDetailsSchema
>;

export const assignProjectMemberToTeamFormSchema = z
  .object({
    teamId: z.string().trim().min(1, "Wybierz zespół"),
    newTeamName: z.string().trim().max(160).optional(),
    roleDefinitionId: z.string().trim().min(1, "Wybierz rolę"),
  })
  .refine((values) => values.teamId !== "new" || Boolean(values.newTeamName), {
    error: "Podaj nazwę nowego zespołu",
    path: ["newTeamName"],
  });

export const assignProjectMemberToTeamSchema =
  assignProjectMemberToTeamFormSchema.safeExtend({
    projectId: z.string().trim().min(1),
    memberId: z.string().trim().min(1),
  });
