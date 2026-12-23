import { foldCaseAndDiacritics } from "@/lib/text-matching";

const MAX_SLUG_LENGTH = 80;

/** Readable start of an article's address; the caller adds the unique end. */
export function articleSlugBase(title: string): string {
  const slug = foldCaseAndDiacritics(title)
    .replaceAll(/[^a-z0-9]+/g, "-")
    .slice(0, MAX_SLUG_LENGTH)
    .replaceAll(/^-+|-+$/g, "");
  return slug === "" ? "artykul" : slug;
}

/** Tags that differ only in case, accents or punctuation are the same tag. */
export function tagSlug(name: string): string {
  return foldCaseAndDiacritics(name)
    .replaceAll(/[^\p{L}\p{N}+#]+/gu, "-")
    .replaceAll(/^-+|-+$/g, "");
}
