import { ProjectForm } from "@/components/projects/project-form";
import { RoleAuthorityProvider } from "@/components/roles/role-authority-provider";
import { db } from "@/db";
import { getCurrentMember } from "@/lib/current-member";
import { isRepositoryRegistered } from "@/lib/github-repository-id";
import { listOrgReposOrEmpty } from "@/lib/integrations/github";
import { can, getMemberPermissions } from "@/lib/permissions";
import { getRoleAuthorityHints } from "@/lib/roles/authority";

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

  const [orgRepos, linkedRepos] = await Promise.all([
    listOrgReposOrEmpty(),
    db.query.projectRepository.findMany(),
  ]);
  const repoOptions = orgRepos
    .filter((repo) => !isRepositoryRegistered(repo, linkedRepos))
    .map((repo) => ({ value: String(repo.id), label: repo.fullName }));

  const preselectedRepo = repoOptions.find(
    (repo) => repo.value === repository || repo.label === repository,
  )?.value;

  const authorityHints = await getRoleAuthorityHints(currentMember?.id);

  return (
    <RoleAuthorityProvider value={authorityHints}>
      <div className="space-y-6">
        <h1 className="text-2xl font-semibold">Dodaj projekt</h1>
        <ProjectForm
          repoOptions={repoOptions}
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
                  projectRoles: [],
                }
          }
        />
      </div>
    </RoleAuthorityProvider>
  );
}
