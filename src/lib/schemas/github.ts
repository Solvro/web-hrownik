import * as z from "zod";

/** "none" means: link the repository to the project without a team. */
export const linkRepoFormSchema = z.object({
  projectId: z.string().trim().min(1, "Wybierz projekt"),
  teamId: z.string().trim(),
});

export type LinkRepoFormValues = z.infer<typeof linkRepoFormSchema>;

/** What GitHub allows in a login: 1-39 alphanumerics and single hyphens, not at the edges. */
export const githubLoginSchema = z
  .string()
  .trim()
  .regex(
    /^[a-z\d](?:[a-z\d]|-(?=[a-z\d])){0,38}$/i,
    "Podaj poprawny login GitHub",
  );

/** What a project team may do on an assigned repository; `admin` is never granted. */
export const teamRepositoryPermissionOptions = [
  "pull",
  "triage",
  "push",
  "maintain",
] as const;

export const teamRepositoryPermissionSchema = z.enum(
  teamRepositoryPermissionOptions,
);

export type TeamRepositoryPermission = z.infer<
  typeof teamRepositoryPermissionSchema
>;

export const teamRepositoryPermissionLabels: Record<
  TeamRepositoryPermission,
  string
> = {
  pull: "Odczyt",
  triage: "Przeglądanie zgłoszeń",
  push: "Zapis",
  maintain: "Zarządzanie",
};

export const assignRepoToTeamFormSchema = z.object({
  teamId: z.string().trim().min(1, "Wybierz zespół"),
  permission: teamRepositoryPermissionSchema,
});
export type AssignRepoToTeamFormValues = z.infer<
  typeof assignRepoToTeamFormSchema
>;
