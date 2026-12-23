import { Plus } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { ArticleSummaryList } from "@/components/knowledge/article-summary";
import { KnowledgeBrowser } from "@/components/knowledge/knowledge-browser";
import { Button } from "@/components/ui/button";
import { canCreateArticles } from "@/lib/knowledge/access";
import { getKnowledgeViewer } from "@/lib/knowledge/current-viewer";
import {
  listArticleProjects,
  listArticles,
  listTags,
} from "@/lib/knowledge/queries";

export const metadata: Metadata = { title: "Baza wiedzy" };

const pageSizeOptions = [12, 24, 48] as const;

export default async function KnowledgePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const viewer = await getKnowledgeViewer();
  if (viewer === null) {
    notFound();
  }
  const parameters = await searchParams;
  const read = (key: string) => {
    const value = parameters[key];
    return typeof value === "string" ? value : "";
  };
  const query = read("q").slice(0, 200);
  const tag = read("tag");
  const project = read("project");
  const sort = read("sort") === "title" ? "title" : "updated";
  const pageSize =
    pageSizeOptions.find((option) => String(option) === read("pageSize")) ??
    pageSizeOptions[0];

  const [result, tags, projects] = await Promise.all([
    listArticles(viewer, {
      query,
      tag: tag === "" ? undefined : tag,
      projectId: project === "" ? undefined : project,
      sort,
      page: Math.trunc(Number(read("page"))) || 1,
      pageSize,
    }),
    listTags(viewer),
    listArticleProjects(viewer),
  ]);
  const filtered = query !== "" || tag !== "" || project !== "";

  return (
    <div className="flex max-w-5xl flex-1 flex-col gap-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <h1 className="text-2xl font-semibold">Baza wiedzy</h1>
        {canCreateArticles(viewer) ? (
          <Button asChild className="w-full sm:w-auto">
            <Link href="/knowledge/new">
              <Plus />
              Dodaj artykuł
            </Link>
          </Button>
        ) : null}
      </div>
      <KnowledgeBrowser
        query={query}
        sort={sort}
        tag={tag}
        project={project}
        page={result.page}
        pageCount={result.pageCount}
        pageSize={pageSize}
        pageSizeOptions={pageSizeOptions}
        total={result.total}
        tags={tags}
        projects={projects}
      >
        {result.articles.length === 0 ? (
          <p className="text-muted-foreground rounded-md border p-4 text-sm">
            {filtered
              ? "Brak artykułów pasujących do filtrów."
              : "Nie ma tu jeszcze żadnych artykułów."}
          </p>
        ) : (
          <ArticleSummaryList articles={result.articles} />
        )}
      </KnowledgeBrowser>
    </div>
  );
}
