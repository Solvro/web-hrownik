import { CreateRepositoryDialog } from "@/components/projects/create-repository-dialog";
import { loadRepositoryTemplates } from "@/lib/projects/new-repository";
import { defaultRepositoryVisibility } from "@/lib/schemas/repositories";

/** „Utwórz nowe repozytorium" on a project page; the caller checks the permission. */
export async function ProjectNewRepository({
  projectId,
  slug,
  visibility,
  teams,
}: {
  projectId: string;
  slug: string;
  visibility: "internal" | "public";
  teams: { id: string; name: string }[];
}) {
  const { templates, failed } = await loadRepositoryTemplates();
  return (
    <div>
      <CreateRepositoryDialog
        mode="existing"
        projectId={projectId}
        teams={teams}
        templates={templates}
        templatesFailed={failed}
        defaultName={slug}
        defaultVisibility={defaultRepositoryVisibility(visibility)}
      />
    </div>
  );
}
