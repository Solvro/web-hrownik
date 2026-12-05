import * as z from "zod";

export const projectFormSchema = z.object({
  name: z.string().trim().min(2, "Podaj nazwę projektu").max(160),
  slug: z
    .string()
    .trim()
    .min(2)
    .max(160)
    .regex(/^[a-z0-9-]+$/, "Tylko małe litery, cyfry i myślniki"),
  status: z.enum(["active", "completed", "suspended"]),
  startedAt: z
    .string()
    .trim()
    .pipe(z.iso.date().or(z.literal("")))
    .optional(),
  visibility: z.enum(["internal", "public"]),
  productionUrl: z.url().optional().or(z.literal("")),
  driveFolderUrl: z.url().optional().or(z.literal("")),
  projectCardDriveUrl: z.url().optional().or(z.literal("")),
  reportDriveUrl: z.url().optional().or(z.literal("")),
  leaderboardLimit: z.int().min(1).max(50),
  leaderboardIncludeExternal: z.boolean(),
  leaderboardIncludeBots: z.boolean(),
  repositoryFullNames: z.array(z.string().trim()),
  projectRoles: z.array(
    z.object({
      memberId: z.string().trim().min(1, "Wybierz osobę"),
      roleDefinitionId: z.string().trim().min(1, "Wybierz rolę"),
      startedAt: z.string().trim().optional(),
      endedAt: z.string().trim().optional(),
    }),
  ),
});

export type ProjectFormValues = z.infer<typeof projectFormSchema>;

const emptyToNull = (value: string) => (value === "" ? null : value);

export const teamFormSchema = z.object({
  name: z.string().trim().min(1, "Podaj nazwę zespołu").max(160),
  githubTeamSlug: z
    .string()
    .trim()
    .max(100)
    .regex(
      /^$|^[a-z0-9_][a-z0-9_-]*$/,
      "Tylko małe litery, cyfry, myślniki i podkreślenia, np. frontend-team",
    )
    .transform(emptyToNull),
  discordRoleId: z
    .string()
    .trim()
    .max(25)
    .regex(/^$|^\d+$/, "ID roli to ciąg cyfr, np. 123456789012345678")
    .transform(emptyToNull),
});

export type TeamFormInput = z.input<typeof teamFormSchema>;
export type TeamFormValues = z.infer<typeof teamFormSchema>;
