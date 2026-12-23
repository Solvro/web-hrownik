import Link from "next/link";

import { Badge } from "@/components/ui/badge";
import { CLUB_TIME_ZONE } from "@/lib/form-dates";
import { knowledgeVisibilityLabels } from "@/lib/knowledge/labels";
import type { KnowledgeVisibility } from "@/lib/schemas/knowledge";

export interface ArticleSummary {
  id: string;
  slug: string;
  title: string;
  visibility: KnowledgeVisibility;
  updatedAt: Date;
  projectName: string | null;
  tags?: { slug: string; name: string }[];
}

export function formatArticleDate(date: Date): string {
  return date.toLocaleDateString("pl-PL", { timeZone: CLUB_TIME_ZONE });
}

export function ArticleSummaryList({
  articles,
}: {
  articles: ArticleSummary[];
}) {
  return (
    <ul className="space-y-2">
      {articles.map((article) => (
        <li key={article.id}>
          <Link
            href={`/knowledge/${article.slug}`}
            transitionTypes={["nav-forward"]}
            className="hover:bg-accent block min-w-0 space-y-1.5 rounded-lg border p-4"
          >
            <h2 className="font-medium wrap-break-word">{article.title}</h2>
            <p className="text-muted-foreground text-xs wrap-break-word">
              {article.projectName === null ? "" : `${article.projectName} · `}
              {knowledgeVisibilityLabels[article.visibility]} · zmieniono{" "}
              {formatArticleDate(article.updatedAt)}
            </p>
            {article.tags === undefined || article.tags.length === 0 ? null : (
              <div className="flex flex-wrap gap-1">
                {article.tags.map((tag) => (
                  <Badge key={tag.slug} variant="secondary">
                    {tag.name}
                  </Badge>
                ))}
              </div>
            )}
          </Link>
        </li>
      ))}
    </ul>
  );
}
