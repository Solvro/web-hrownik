import { ProjectForm } from "@/components/projects/project-form";
import { db } from "@/db";
import { getCurrentMember } from "@/lib/current-member";
import { isRepositoryRegistered } from "@/lib/github-repository-id";
import {
  isGithubConfigured,
  listOrgReposOrEmpty,
} from "@/lib/integrations/github";
import { listOrgProjects } from "@/lib/integrations/github-projects";
import { can, getMemberPermissions } from "@/lib/permissions";
import { loadRepositoryTemplates } from "@/lib/projects/new-repository";

export default async function NewProjectPage({
  searchParams,
}: {
  searchParams: Promise<{ repository?: string }>;
}) {
  const { repository } = await searchParams;
  const currentMember = await getCurrentMember();
  const permissions =
    currentMember === null
      ? null
      : await getMemberPermissions(currentMember.id);

  if (permissions === null || !can(permissions, "projects", "write")) {
    return (
      <p className="text-muted-foreground">
        Tylko zarząd może tworzyć projekty.
      </p>
    );
  }

  const [orgRepos, linkedRepos, githubProjects] = await Promise.all([
    listOrgReposOrEmpty(),
    db.query.projectRepository.findMany(),
    listOrgProjects(),
  ]);
  const repoOptions = orgRepos
    .filter((repo) => !isRepositoryRegistered(repo, linkedRepos))
    .map((repo) => ({ value: String(repo.id), label: repo.fullName }));

  const preselectedRepo = repoOptions.find(
    (repo) => repo.value === repository || repo.label === repository,
  )?.value;

  const canCreateRepositories =
    isGithubConfigured() && can(permissions, "projects", "write");

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold">Dodaj projekt</h1>
      <ProjectForm
        newRepositoryTemplates={
          canCreateRepositories ? await loadRepositoryTemplates() : null
        }
        canCreateGithubTeams={
          isGithubConfigured() && can(permissions, "integrations", "write")
        }
        repoOptions={repoOptions}
        githubProjects={githubProjects}
        defaultValues={
          preselectedRepo === undefined
            ? undefined
            : {
                name: "",
                slug: "",
                status: "active",
                startedAt: "",
                visibility: "internal",
                productionUrl: "",
                driveFolderUrl: "",
                projectCardDriveUrl: "",
                reportDriveUrl: "",
                leaderboardLimit: 5,
                leaderboardIncludeExternal: true,
                leaderboardIncludeBots: false,
                repositoryIds: [preselectedRepo],
                githubProjectId: "",
                projectRoles: [],
              }
        }
      />
    </div>
  );
}
