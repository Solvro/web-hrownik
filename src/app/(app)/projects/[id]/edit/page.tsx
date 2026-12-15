import { and, asc, eq, sql } from "drizzle-orm";
import { notFound } from "next/navigation";

import { SubjectAccessCard } from "@/components/access/subject-access-card";
import { PageNavigation } from "@/components/page-navigation";
import { NewTeamForm } from "@/components/projects/new-team-form";
import { ProjectForm } from "@/components/projects/project-form";
import type { AvailableMember } from "@/components/projects/team-panel";
import { TeamPanel } from "@/components/projects/team-panel";
import { RoleAuthorityProvider } from "@/components/roles/role-authority-provider";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { db } from "@/db";
import { githubActivityEvent } from "@/db/schema/github";
import { member } from "@/db/schema/members";
import { project, projectStatus } from "@/db/schema/projects";
import { roleDefinition } from "@/db/schema/roles";
import type { TeamGithubChip } from "@/lib/access/github-teams-view";
import { loadTeamGithubChips } from "@/lib/access/github-teams-view";
import {
  listAccessTargets,
  listIntegrationProviders,
} from "@/lib/access/views";
import { getCurrentMember } from "@/lib/current-member";
import {
  isRepositoryRegistered,
  repositorySelectionId,
} from "@/lib/github-repository-id";
import { listOrgReposOrEmpty } from "@/lib/integrations/github";
import { can, canManageProject, getMemberPermissions } from "@/lib/permissions";
import { toProjectStartDate } from "@/lib/project-dates";
import { getRoleAuthorityHints } from "@/lib/roles/authority";

export default async function EditProjectPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const hasAccessProviders = listIntegrationProviders().length > 0;
  const { id: slug } = await params;

  const projectRow = await db.query.project.findFirst({
    where: eq(project.slug, slug),
    with: {
      repositories: true,
      roleAssignments: { with: { roleDefinition: true } },
      teams: {
        with: {
          members: { with: { member: true, roleDefinition: true } },
          repositories: { with: { projectRepository: true } },
        },
      },
    },
  });
  if (projectRow === undefined) {
    notFound();
  }

  const statusHistory = await db.query.projectStatus.findMany({
    where: eq(projectStatus.projectId, projectRow.id),
    orderBy: (ps, { desc }) => desc(ps.createdAt),
  });

  const currentMember = await getCurrentMember();
  const permissions =
    currentMember === null
      ? null
      : await getMemberPermissions(currentMember.id);
  if (permissions === null || !canManageProject(permissions, projectRow.id)) {
    return (
      <p className="text-muted-foreground">
        Brak uprawnień do edycji tego projektu.
      </p>
    );
  }

  const githubConfigured = listIntegrationProviders().some(
    ({ key }) => key === "github",
  );
  const githubChips: Record<string, TeamGithubChip> = githubConfigured
    ? await loadTeamGithubChips(projectRow.id)
    : {};
  const githubTargets = githubConfigured
    ? await listAccessTargets("github")
    : [];
  const [
    allMembers,
    projectRoleDefinitions,
    projectTeamRoleDefinitions,
    firstEvent,
    membersWithProjectEvents,
    orgRepos,
    allLinkedRepos,
  ] = await Promise.all([
    db.query.member.findMany({ orderBy: asc(member.fullName) }),
    db.query.roleDefinition.findMany({
      where: eq(roleDefinition.scope, "project"),
      orderBy: asc(roleDefinition.name),
    }),
    db.query.roleDefinition.findMany({
      where: eq(roleDefinition.scope, "project_team"),
      orderBy: asc(roleDefinition.name),
    }),
    db.query.githubActivityEvent.findFirst({
      where: eq(githubActivityEvent.projectId, projectRow.id),
      orderBy: asc(githubActivityEvent.occurredAt),
    }),
    db
      .selectDistinct({ memberId: githubActivityEvent.memberId })
      .from(githubActivityEvent)
      .where(
        and(
          eq(githubActivityEvent.projectId, projectRow.id),
          sql`${githubActivityEvent.memberId} IS NOT NULL`,
        ),
      ),
    listOrgReposOrEmpty(),
    db.query.projectRepository.findMany({
      columns: {
        projectId: true,
        githubRepoId: true,
        githubRepoFullName: true,
      },
    }),
  ]);

  // Repos linked to this project stay selectable even when GitHub can't
  // list them (integration off, repo renamed or moved), so saving the form
  // doesn't silently unlink them.
  const linkedRepoIds = projectRow.repositories.map((repo) =>
    repositorySelectionId(repo),
  );
  // Preserve this project's known selections; hide legacy matches everywhere
  // until reconciliation recovers their IDs instead of offering a second row.
  const unavailable = allLinkedRepos.filter(
    (repo) => repo.projectId !== projectRow.id || repo.githubRepoId === "0",
  );
  const optionsById = new Map(
    projectRow.repositories.map((repo) => [
      repositorySelectionId(repo),
      {
        value: repositorySelectionId(repo),
        label: repo.githubRepoFullName,
      },
    ]),
  );
  for (const repo of orgRepos) {
    const id = String(repo.id);
    if (!isRepositoryRegistered(repo, unavailable)) {
      optionsById.set(id, { value: id, label: repo.fullName });
    }
  }
  const repoOptions = [...optionsById.values()].toSorted((a, b) =>
    a.label.localeCompare(b.label),
  );

  const projectContributorIds = new Set(
    membersWithProjectEvents
      .map((row) => row.memberId)
      .filter((id): id is string => id !== null),
  );
  const projectStartDate = toProjectStartDate(projectRow.startedAt);

  const authorityHints = await getRoleAuthorityHints(currentMember?.id);

  return (
    <RoleAuthorityProvider value={authorityHints}>
      <div className="space-y-6">
        <PageNavigation
          items={[
            { href: "/projects", label: "Projekty" },
            { href: `/projects/${projectRow.slug}`, label: projectRow.name },
            { href: `/projects/${projectRow.slug}/edit`, label: "Edycja" },
          ]}
        />
        <h1 className="text-2xl font-semibold break-words">
          Edytuj: {projectRow.name}
        </h1>
        <ProjectForm
          mode="edit"
          projectId={projectRow.id}
          repoOptions={repoOptions}
          statusHistory={statusHistory.map((entry) => ({
            id: entry.id,
            status: entry.status,
            createdAt: entry.createdAt,
          }))}
          memberOptions={allMembers.map((memberRow) => ({
            id: memberRow.id,
            fullName: memberRow.fullName,
          }))}
          projectRoleDefinitions={projectRoleDefinitions.map((role) => ({
            id: role.id,
            name: role.name,
          }))}
          defaultValues={{
            name: projectRow.name,
            slug: projectRow.slug,
            status: projectRow.status,
            startedAt: projectStartDate ?? "",
            visibility: projectRow.visibility,
            productionUrl: projectRow.productionUrl ?? "",
            driveFolderUrl: projectRow.driveFolderUrl ?? "",
            projectCardDriveUrl: projectRow.projectCardDriveUrl ?? "",
            reportDriveUrl: projectRow.reportDriveUrl ?? "",
            leaderboardLimit: projectRow.leaderboardLimit,
            leaderboardIncludeExternal: projectRow.leaderboardIncludeExternal,
            leaderboardIncludeBots: projectRow.leaderboardIncludeBots,
            repositoryIds: linkedRepoIds,
            projectRoles: projectRow.roleAssignments
              .filter(
                (assignment) =>
                  assignment.roleDefinition.scope === "project" &&
                  assignment.projectId === projectRow.id,
              )
              .map((assignment) => ({
                memberId: assignment.memberId,
                roleDefinitionId: assignment.roleDefinitionId,
                startedAt: toDateInput(assignment.startedAt),
                endedAt:
                  assignment.endedAt === null
                    ? ""
                    : toDateInput(assignment.endedAt),
              })),
          }}
        />
        <Card size="sm">
          <CardHeader>
            <CardTitle>Zespoły projektu</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {projectRow.teams.length === 0 ? (
              <p className="text-muted-foreground text-sm">
                Ten projekt nie ma jeszcze zespołów.
              </p>
            ) : null}
            {projectRow.teams.map((teamRow) => {
              const availableMembersTyped: AvailableMember[] = allMembers
                .filter(
                  (memberRow) =>
                    !teamRow.members.some(
                      (teamMembership) =>
                        teamMembership.memberId === memberRow.id &&
                        teamMembership.leftAt === null,
                    ),
                )
                .map((memberRow) => ({
                  id: memberRow.id,
                  fullName: memberRow.fullName,
                  status: memberRow.status,
                  hasProjectContributions: projectContributorIds.has(
                    memberRow.id,
                  ),
                  hasTeamContributions: projectContributorIds.has(memberRow.id),
                }));

              return (
                <div
                  key={teamRow.id}
                  className="space-y-2 rounded-md border p-3"
                >
                  <TeamPanel
                    teamId={teamRow.id}
                    hasAccessProviders={hasAccessProviders}
                    githubChip={githubChips[teamRow.id]}
                    githubTargets={githubTargets.filter(
                      ({ kind }) => kind === "github_team",
                    )}
                    canEditMappings={can(permissions, "integrations", "write")}
                    teamName={teamRow.name}
                    canManage
                    roleDefinitions={projectTeamRoleDefinitions.map((role) => ({
                      id: role.id,
                      name: role.name,
                    }))}
                    members={teamRow.members.map((teamMembership) => ({
                      teamMemberId: teamMembership.id,
                      memberId: teamMembership.memberId,
                      fullName: teamMembership.member.fullName,
                      roleDefinitionId: teamMembership.roleDefinitionId,
                      roleDefinitionName: teamMembership.roleDefinition.name,
                      joinedAt: teamMembership.joinedAt,
                      leftAt: teamMembership.leftAt,
                    }))}
                    repositories={projectRow.repositories.map((repo) => ({
                      id: repo.id,
                      name: repo.githubRepoFullName,
                    }))}
                    selectedRepositoryIds={teamRow.repositories.map(
                      (repo) => repo.projectRepositoryId,
                    )}
                    repositoryPermissions={Object.fromEntries(
                      teamRow.repositories.map((repo) => [
                        repo.projectRepositoryId,
                        repo.permission,
                      ]),
                    )}
                    availableMembers={availableMembersTyped}
                    projectStartedAt={projectStartDate ?? undefined}
                    projectEndedAt={
                      projectRow.endedAt === null
                        ? undefined
                        : toDateInput2(projectRow.endedAt)
                    }
                    firstCommitDate={
                      firstEvent === undefined
                        ? undefined
                        : firstEvent.occurredAt.toISOString().slice(0, 10)
                    }
                  />
                </div>
              );
            })}
            <NewTeamForm projectId={projectRow.id} />
          </CardContent>
        </Card>
        <SubjectAccessCard
          subject={{ type: "project", id: projectRow.id }}
          permissions={permissions}
        />
      </div>
    </RoleAuthorityProvider>
  );
}

function toDateInput(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function toDateInput2(date: Date): string {
  return date.toISOString().slice(0, 10);
}
