import * as z from "zod";

/** "none" means: link the repository to the project without a team. */
export const linkRepoFormSchema = z.object({
  projectId: z.string().trim().min(1, "Wybierz projekt"),
  teamId: z.string().trim(),
});

export type LinkRepoFormValues = z.infer<typeof linkRepoFormSchema>;
