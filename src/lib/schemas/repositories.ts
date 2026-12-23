import * as z from "zod";

import { teamRepositoryPermissionSchema } from "@/lib/schemas/github";

export const REPOSITORY_NAME_TAKEN_MESSAGE =
  "Repozytorium o tej nazwie już istnieje w organizacji. Wybierz inną nazwę.";

const RENAMED_PREFIX = "Nazwa ";

/** The name leads to a repository that was renamed or moved. */
export function repositoryRenamedMessage(
  name: string,
  currentFullName: string,
) {
  return `${RENAMED_PREFIX}${name} prowadzi do repozytorium ${currentFullName}, które zostało przemianowane lub przeniesione. Użycie jej zepsułoby stare linki, więc wybierz inną nazwę.`;
}

/** Refusals that belong next to the name field. */
export function isRepositoryNameRefusal(message: string | null): boolean {
  return (
    message !== null &&
    (message === REPOSITORY_NAME_TAKEN_MESSAGE ||
      (message.startsWith(RENAMED_PREFIX) &&
        message.includes(" prowadzi do repozytorium ")))
  );
}

/** Starts the refusal of a failed check before a new project is saved. */
export const REPOSITORY_CHECK_FAILED_PREFIX =
  "Projekt nie został zapisany, bo nowego repozytorium nie da się utworzyć. ";

const NAME_PATTERN = /^[\w.-]+$/;

/** GitHub's rules for a repository name, as far as they can be checked offline. */
export const repositoryNameSchema = z
  .string()
  .trim()
  .min(1, "Podaj nazwę repozytorium")
  .max(100, "Nazwa repozytorium może mieć najwyżej 100 znaków")
  .regex(
    NAME_PATTERN,
    "Użyj tylko liter (bez polskich znaków), cyfr oraz znaków - _ i kropki",
  )
  .refine(
    (name) => name !== "." && name !== "..",
    "Ta nazwa jest zarezerwowana",
  )
  .refine(
    (name) => !name.toLowerCase().endsWith(".git"),
    "Nazwa nie może kończyć się na .git",
  );

export const newRepositoryVisibilitySchema = z.enum(["private", "public"]);
export type NewRepositoryVisibility = z.infer<
  typeof newRepositoryVisibilitySchema
>;

export const newRepositoryVisibilityLabels: Record<
  NewRepositoryVisibility,
  string
> = {
  private: "Prywatne",
  public: "Publiczne",
};

export const newRepositoryTeamSchema = z.object({
  teamId: z.string().trim().min(1, "Wybierz zespół"),
  permission: teamRepositoryPermissionSchema,
});

/** What the person chose; the server turns it into a plan and checks it again. */
export const newRepositorySchema = z.object({
  name: repositoryNameSchema,
  // One line: GitHub refuses control characters, and the summary shows what is sent.
  description: z
    .string()
    .trim()
    .max(350)
    .transform((value) => value.replaceAll(/[\s\p{Cc}]+/gu, " ").trim()),
  visibility: newRepositoryVisibilitySchema,
  /** Numeric GitHub id of a template repository; "" is an empty repository with a README. */
  templateId: z.string().trim().regex(/^\d*$/),
  teams: z.array(newRepositoryTeamSchema).max(20),
});

export type NewRepositoryValues = z.infer<typeof newRepositorySchema>;

/** The default visibility follows the project's. */
export function defaultRepositoryVisibility(
  projectVisibility: "internal" | "public",
): NewRepositoryVisibility {
  return projectVisibility === "public" ? "public" : "private";
}
