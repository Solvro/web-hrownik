import { Pencil } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { deleteKnowledgeArticle } from "@/actions/knowledge";
import { DeleteButton } from "@/components/delete-button";
import { formatArticleDate } from "@/components/knowledge/article-summary";
import { MarkdownContent } from "@/components/knowledge/markdown-content";
import { PageNavigation } from "@/components/page-navigation";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { canManageArticle } from "@/lib/knowledge/access";
import { getKnowledgeViewer } from "@/lib/knowledge/current-viewer";
import { knowledgeVisibilityLabels } from "@/lib/knowledge/labels";
import { getArticle } from "@/lib/knowledge/queries";

const REMOVED_PERSON = "usunięta osoba";

interface Props {
  params: Promise<{ slug: string }>;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const viewer = await getKnowledgeViewer();
  const { slug } = await params;
  const article = viewer === null ? null : await getArticle(viewer, slug);
  return { title: article?.title ?? "Baza wiedzy" };
}

export default async function ArticlePage({ params }: Props) {
  const viewer = await getKnowledgeViewer();
  const { slug } = await params;
  const article = viewer === null ? null : await getArticle(viewer, slug);
  if (viewer === null || article === null) {
    notFound();
  }
  const canManage = canManageArticle(viewer, article);

  return (
    <article className="max-w-3xl space-y-6">
      <PageNavigation
        items={[
          { href: "/knowledge", label: "Baza wiedzy" },
          { href: `/knowledge/${article.slug}`, label: article.title },
        ]}
      />
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 space-y-2">
          <h1 className="text-2xl font-semibold wrap-break-word">
            {article.title}
          </h1>
          <div className="flex flex-wrap gap-1">
            <Badge variant="outline">
              {knowledgeVisibilityLabels[article.visibility]}
            </Badge>
            {article.project === null ? null : (
              <Badge variant="outline" asChild>
                <Link href={`/projects/${article.project.slug}`}>
                  {article.project.name}
                </Link>
              </Badge>
            )}
            {article.tags.map((tag) => (
              <Badge key={tag.slug} variant="secondary" asChild>
                <Link href={`/knowledge?tag=${encodeURIComponent(tag.slug)}`}>
                  {tag.name}
                </Link>
              </Badge>
            ))}
          </div>
          <p className="text-muted-foreground text-sm">
            Autor: {article.authorName ?? REMOVED_PERSON} ·{" "}
            {formatArticleDate(article.createdAt)}
            <br />
            Ostatnia zmiana: {article.editorName ?? REMOVED_PERSON} ·{" "}
            {formatArticleDate(article.updatedAt)}
          </p>
        </div>
        {canManage ? (
          <div className="flex shrink-0 gap-2">
            <Button asChild variant="outline">
              <Link
                href={`/knowledge/${article.slug}/edit`}
                transitionTypes={["nav-forward"]}
              >
                <Pencil />
                Edytuj
              </Link>
            </Button>
            <DeleteButton
              action={deleteKnowledgeArticle.bind(null, article.id)}
              confirmMessage={`Na pewno usunąć artykuł "${article.title}"? Tej operacji nie można cofnąć.`}
            >
              Usuń
            </DeleteButton>
          </div>
        ) : null}
      </div>
      <MarkdownContent content={article.content} />
    </article>
  );
}
