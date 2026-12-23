import * as z from "zod";

export const KNOWLEDGE_VISIBILITIES = [
  "all_members",
  "project",
  "project_leads",
  "board",
] as const;

export type KnowledgeVisibility = (typeof KNOWLEDGE_VISIBILITIES)[number];

export const MAX_TAGS = 10;
export const MAX_TAG_LENGTH = 40;

/** The form's comma-separated tags as a list without blanks. */
export function splitTags(value: string): string[] {
  return value
    .split(",")
    .map((tag) => tag.trim().replaceAll(/\s+/g, " "))
    .filter((tag) => tag !== "");
}

export const knowledgeArticleSchema = z
  .object({
    title: z
      .string()
      .trim()
      .min(2, "Podaj tytuł, co najmniej 2 znaki")
      .max(160),
    content: z.string().trim().min(1, "Wpisz treść artykułu").max(100_000),
    visibility: z.enum(KNOWLEDGE_VISIBILITIES),
    /** Empty when the article isn't pinned to a project. */
    projectId: z.string().trim(),
    tags: z
      .string()
      .trim()
      .refine((value) => splitTags(value).length <= MAX_TAGS, {
        error: `Dodaj najwyżej ${MAX_TAGS} tagów`,
      })
      .refine(
        (value) =>
          splitTags(value).every((tag) => tag.length <= MAX_TAG_LENGTH),
        { error: `Jeden tag może mieć najwyżej ${MAX_TAG_LENGTH} znaków` },
      ),
    /** Edit form only: when the article was last changed as the form opened. */
    loadedUpdatedAt: z.string().trim().optional(),
  })
  .refine((value) => value.visibility !== "project" || value.projectId !== "", {
    error: "Wybierz projekt",
    path: ["projectId"],
  });

export type KnowledgeArticleValues = z.infer<typeof knowledgeArticleSchema>;
