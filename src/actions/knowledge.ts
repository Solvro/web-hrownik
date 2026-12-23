"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { requireCurrentActor } from "@/lib/current-actor";
import {
  createArticle,
  deleteArticle,
  updateArticle,
} from "@/lib/knowledge/operations";
import type { KnowledgeArticleValues } from "@/lib/schemas/knowledge";

function revalidateKnowledge() {
  revalidatePath("/knowledge", "layout");
  revalidatePath("/(app)/projects/[id]", "page");
}

export async function createKnowledgeArticle(input: KnowledgeArticleValues) {
  const { slug } = await createArticle(await requireCurrentActor(), input);
  revalidateKnowledge();
  return { slug };
}

export async function updateKnowledgeArticle(
  articleId: string,
  input: KnowledgeArticleValues,
) {
  const { slug } = await updateArticle(
    await requireCurrentActor(),
    articleId,
    input,
  );
  revalidateKnowledge();
  return { slug };
}

export async function deleteKnowledgeArticle(articleId: string) {
  await deleteArticle(await requireCurrentActor(), articleId);
  revalidateKnowledge();
  redirect("/knowledge");
}
