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
