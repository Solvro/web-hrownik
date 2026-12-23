import { Plus } from "lucide-react";
import Link from "next/link";

import { ArticleSummaryList } from "@/components/knowledge/article-summary";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { Actor } from "@/lib/actor";
import { canManageArticle } from "@/lib/knowledge/access";
import { listProjectArticles } from "@/lib/knowledge/queries";

export async function ProjectKnowledgeCard({
  actor,
  projectId,
}: {
  actor: Actor;
  projectId: string;
}) {
  const articles = await listProjectArticles(actor, projectId);
  const canAdd = canManageArticle(actor, {
    projectId,
    visibility: "project",
  });
  return (
    <Card size="sm">
      <CardHeader>
        <div className="flex items-center justify-between gap-2">
          <CardTitle>Wiedza</CardTitle>
          {canAdd ? (
            <Button asChild variant="outline" size="sm">
              <Link href={`/knowledge/new?project=${projectId}`}>
                <Plus />
                Dodaj
              </Link>
            </Button>
          ) : null}
        </div>
      </CardHeader>
      <CardContent>
        {articles.length === 0 ? (
          <p className="text-muted-foreground text-sm">
            Ten projekt nie ma jeszcze artykułów.
          </p>
        ) : (
          <ArticleSummaryList
            articles={articles.map((article) => ({
              ...article,
              projectName: null,
            }))}
          />
        )}
      </CardContent>
    </Card>
  );
}
