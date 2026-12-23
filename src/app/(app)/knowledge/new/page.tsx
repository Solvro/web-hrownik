import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { ArticleForm } from "@/components/knowledge/article-form";
import {
  assignableVisibilities,
  canCreateArticles,
  canWriteAllKnowledge,
} from "@/lib/knowledge/access";
import { getKnowledgeViewer } from "@/lib/knowledge/current-viewer";
import { listPinnableProjects, listTags } from "@/lib/knowledge/queries";

export const metadata: Metadata = { title: "Dodaj artykuł" };

export default async function NewArticlePage({
  searchParams,
}: {
  searchParams: Promise<{ project?: string }>;
}) {
  const viewer = await getKnowledgeViewer();
  if (viewer === null || !canCreateArticles(viewer)) {
    notFound();
  }
  const { project: requested } = await searchParams;
  const [projects, tags] = await Promise.all([
    listPinnableProjects(viewer),
    listTags(viewer),
  ]);
  const everything = canWriteAllKnowledge(viewer);
  const projectId =
    projects.find((project) => project.id === requested)?.id ??
    (!everything && projects.length === 1 ? projects[0].id : "");

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold">Dodaj artykuł</h1>
      <ArticleForm
        defaultValues={{
          title: "",
          content: "",
          visibility:
            projectId === "" && everything ? "all_members" : "project",
          projectId,
          tags: "",
        }}
        visibilities={assignableVisibilities(viewer)}
        projects={projects}
        projectRequired={!everything}
        tagSuggestions={tags.map((tag) => tag.name)}
        cancelHref="/knowledge"
      />
    </div>
  );
}
