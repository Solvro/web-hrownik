import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { ArticleForm } from "@/components/knowledge/article-form";
import { PageNavigation } from "@/components/page-navigation";
import {
  assignableVisibilities,
  canManageArticle,
  canWriteAllKnowledge,
} from "@/lib/knowledge/access";
import { getKnowledgeViewer } from "@/lib/knowledge/current-viewer";
import {
  getArticle,
  listPinnableProjects,
  listTags,
} from "@/lib/knowledge/queries";

export const metadata: Metadata = { title: "Edycja artykułu" };

export default async function EditArticlePage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const viewer = await getKnowledgeViewer();
  const { slug } = await params;
  const article = viewer === null ? null : await getArticle(viewer, slug);
  if (
    viewer === null ||
    article === null ||
    !canManageArticle(viewer, article)
  ) {
    notFound();
  }
  const [projects, tags] = await Promise.all([
    listPinnableProjects(viewer),
    listTags(viewer),
  ]);

  return (
    <div className="space-y-6">
      <PageNavigation
        items={[
          { href: "/knowledge", label: "Baza wiedzy" },
          { href: `/knowledge/${article.slug}`, label: article.title },
          { href: `/knowledge/${article.slug}/edit`, label: "Edycja" },
        ]}
      />
      <h1 className="text-2xl font-semibold wrap-break-word">
        Edytuj: {article.title}
      </h1>
      <ArticleForm
        key={article.id}
        articleId={article.id}
        defaultValues={{
          title: article.title,
          content: article.content,
          visibility: article.visibility,
          projectId: article.projectId ?? "",
          tags: article.tags.map((tag) => tag.name).join(", "),
          loadedUpdatedAt: article.updatedAt.toISOString(),
        }}
        visibilities={assignableVisibilities(viewer)}
        projects={projects}
        projectRequired={!canWriteAllKnowledge(viewer)}
        tagSuggestions={tags.map((tag) => tag.name)}
        cancelHref={`/knowledge/${article.slug}`}
      />
    </div>
  );
}
