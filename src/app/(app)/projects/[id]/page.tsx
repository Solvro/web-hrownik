import { asc, desc, eq } from "drizzle-orm";
import { FileWarning, Pencil, Wallet } from "lucide-react";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";

import { deleteProject, previewDeleteProject } from "@/actions/projects";
import { ActivityTimeline } from "@/components/activity-timeline";
import { DeleteButton } from "@/components/delete-button";
import { ProjectKnowledgeCard } from "@/components/knowledge/project-knowledge-card";
import { PageNavigation } from "@/components/page-navigation";
import { AssignActivityMemberToTeam } from "@/components/projects/assign-activity-member-to-team";
import { ContributorLeaderboardCard } from "@/components/projects/contributor-leaderboard";
import { CreateRepositoryDialog } from "@/components/projects/create-repository-dialog";
import { ProjectActivityPanel } from "@/components/projects/project-activity-panel";
import { ProjectClosingSection } from "@/components/projects/project-closing-section";
import { ProjectLinkPills } from "@/components/projects/project-link-pills";
import { TeamPanel } from "@/components/projects/team-panel";
import { ReadmeCard } from "@/components/publishing/readme-card";
import { ProjectStatusBadge } from "@/components/status-badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { db } from "@/db";
import { githubActivityEvent } from "@/db/schema/github";
import { knowledgeArticle } from "@/db/schema/knowledge";
import { project } from "@/db/schema/projects";
import { roleDefinition } from "@/db/schema/roles";
import { listIntegrationProviders } from "@/lib/access/views";
import { projectBudgetAccess } from "@/lib/budgets/access";
import {
  countProjectBudgetCommitments,
  findProjectBudget,
} from "@/lib/budgets/queries";
import { getCurrentMember } from "@/lib/current-member";
import { toOptionalFormDate } from "@/lib/form-dates";
import { isGithubConfigured } from "@/lib/integrations/github";
import {
  fallbackActivityTitle,
  getContributorRanking,
  getProjectDailyActivity,
} from "@/lib/integrations/github-activity";
import { getKnowledgeViewer } from "@/lib/knowledge/current-viewer";
import { can, canManageProject, getMemberPermissions } from "@/lib/permissions";
import { declineNumeric } from "@/lib/polish";
import { projectEndDate } from "@/lib/project-dates";
import { getRoleAssignmentAccess } from "@/lib/roles/authority";
import { defaultRepositoryVisibility } from "@/lib/schemas/repositories";

const DAY_MS = 24 * 60 * 60 * 1000;
const RECENT_ACTIVITY_PREVIEW_LIMIT = 5;

export default async function ProjectPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ ingestActivity?: string }>;
}) {
  const hasAccessProviders = listIntegrationProviders().length > 0;
  const { id: slug } = await params;
  const { ingestActivity } = await searchParams;

  const projectRow = await db.query.project.findFirst({
    where: eq(project.slug, slug),
    with: {
      repositories: true,
      roleAssignments: { with: { member: true, roleDefinition: true } },
      teams: {
        with: {
          members: { with: { member: true, roleDefinition: true } },
          repositories: { with: { projectRepository: true } },
        },
      },
    },
  });
  if (projectRow === undefined) {
    // Links that must not show the project's name carry its id.
    const byId = await db.query.project.findFirst({
      where: eq(project.id, slug),
      columns: { slug: true },
    });
    if (byId !== undefined) {
      redirect(`/projects/${byId.slug}`);
    }
    notFound();
  }
  const projectId = projectRow.id;
  const projectStartDate = toOptionalFormDate(projectRow.startedAt);
  const projectEndedAt = projectEndDate(projectRow);

  const currentMember = await getCurrentMember();
  const permissions =
    currentMember === null
      ? null
      : await getMemberPermissions(currentMember.id);
  const canManage =
    permissions !== null && canManageProject(permissions, projectId);
  const canAddMembers =
    permissions !== null && can(permissions, "members", "write");
  const canWriteProjects =
    permissions !== null && can(permissions, "projects", "write");
  const knowledgeViewer = await getKnowledgeViewer();
  // Only the number: the deleter is warned, titles stay with their readers.
  const articleCount = canWriteProjects
    ? await db.$count(
        knowledgeArticle,
        eq(knowledgeArticle.projectId, projectId),
      )
    : 0;
  const canSeeBudget =
    permissions !== null && projectBudgetAccess(permissions, projectId).canView;
  // Only what the viewer may see of the budget is mentioned before deleting.
  const budgetDeletionNote =
    canWriteProjects &&
    canSeeBudget &&
    (await findProjectBudget(projectId)) !== undefined
      ? (await countProjectBudgetCommitments(projectId)) > 0
        ? " Budżet projektu ma pozycje zaakceptowane, poniesione lub rozliczone, więc projektu nie da się usunąć, dopóki ich nie usuniesz albo nie odrzucisz."
        : " Razem z projektem zniknie jego budżet (planowane i odrzucone pozycje)."
      : "";
  const projectRoleDefinitions = await db.query.roleDefinition.findMany({
    where: eq(roleDefinition.scope, "project_team"),
    orderBy: asc(roleDefinition.name),
  });
  const activeProjectRoles = projectRow.roleAssignments.filter(
    (assignment) =>
      assignment.endedAt === null &&
      assignment.roleDefinition.scope === "project",
  );

  const activityEvents = await db.query.githubActivityEvent.findMany({
    where: eq(githubActivityEvent.projectId, projectId),
    orderBy: desc(githubActivityEvent.occurredAt),
    limit: RECENT_ACTIVITY_PREVIEW_LIMIT + 1,
    with: { member: true, projectRepository: true },
  });
  const hasMoreActivity = activityEvents.length > RECENT_ACTIVITY_PREVIEW_LIMIT;
  const recentActivity = activityEvents.slice(0, RECENT_ACTIVITY_PREVIEW_LIMIT);
  const teamOptions = projectRow.teams.map((teamRow) => ({
    id: teamRow.id,
    name: teamRow.name,
  }));
  const activeProjectMemberIds = new Set(
    projectRow.teams.flatMap((teamRow) =>
      teamRow.members
        .filter((teamMembership) => teamMembership.leftAt === null)
        .map((teamMembership) => teamMembership.memberId),
    ),
  );
  const unassignedActivityMemberById = new Map<
    string,
    NonNullable<(typeof activityEvents)[number]["member"]>
  >();
  for (const event of activityEvents) {
    if (event.member !== null && !activeProjectMemberIds.has(event.member.id)) {
      unassignedActivityMemberById.set(event.member.id, event.member);
    }
  }
  const unassignedActivityMembers = [...unassignedActivityMemberById.values()];

  const now = Date.now();
  const rankingOptions = {
    includeExternal: projectRow.leaderboardIncludeExternal,
    includeBots: projectRow.leaderboardIncludeBots,
  };
  const [weeklyRanking, monthlyRanking, allTimeRanking, dailyActivity] =
    await Promise.all([
      getContributorRanking(
        projectId,
        new Date(now - 7 * DAY_MS),
        projectRow.leaderboardLimit,
        rankingOptions,
      ),
      getContributorRanking(
        projectId,
        new Date(now - 30 * DAY_MS),
        projectRow.leaderboardLimit,
        rankingOptions,
      ),
      getContributorRanking(
        projectId,
        undefined,
        projectRow.leaderboardLimit,
        rankingOptions,
      ),
      getProjectDailyActivity(projectId),
    ]);

  const missingDocumentation: string[] = [];
  if (projectRow.projectCardDriveUrl === null) {
    missingDocumentation.push("karty projektu");
  }
  if (projectRow.status === "completed" && projectRow.reportDriveUrl === null) {
    missingDocumentation.push("sprawozdania");
  }

  const assignmentAccess = await getRoleAssignmentAccess(currentMember?.id, {
    projectId: projectRow.id,
  });

  return (
    <div className="max-w-5xl space-y-8">
      <PageNavigation
        items={[
          { href: "/projects", label: "Projekty" },
          { href: `/projects/${projectRow.slug}`, label: projectRow.name },
        ]}
      />
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-semibold break-words">
              {projectRow.name}
            </h1>
            <ProjectStatusBadge status={projectRow.status} />
            {projectRow.startedAt === null ? (
              <a
                href={projectRow.projectCardDriveUrl ?? undefined}
                target={
                  projectRow.projectCardDriveUrl === null ? undefined : "_blank"
                }
                rel="noopener noreferrer"
                className="text-destructive hover:text-destructive/80"
                title={
                  projectRow.projectCardDriveUrl === null
                    ? "Brak daty rozpoczęcia"
                    : "Brak daty rozpoczęcia — otwórz kartę projektu"
                }
              >
                <FileWarning className="size-5" />
              </a>
            ) : null}
            {missingDocumentation.length === 0 ? null : (
              <Badge
                variant="destructive"
                className="gap-1"
                asChild={canManage}
              >
                {canManage ? (
                  <Link href={`/projects/${projectRow.slug}/edit`}>
                    <FileWarning className="size-3" />
                    {missingDocumentation.length === 2
                      ? "Brak dokumentacji"
                      : missingDocumentation[0] === "karty projektu"
                        ? "Brak karty projektu"
                        : "Brak sprawozdania"}
                  </Link>
                ) : (
                  <>
                    <FileWarning className="size-3" />
                    {missingDocumentation.length === 2
                      ? "Brak dokumentacji"
                      : missingDocumentation[0] === "karty projektu"
                        ? "Brak karty projektu"
                        : "Brak sprawozdania"}
                  </>
                )}
              </Badge>
            )}
          </div>
          <p className="text-muted-foreground flex items-center gap-2 text-sm">
            {projectRow.visibility === "public" ? "publiczny" : "wewnętrzny"}
            {projectRow.startedAt === null ? null : (
              <span>
                · {new Date(projectRow.startedAt).toLocaleDateString("pl-PL")}
              </span>
            )}
            {projectEndedAt === null ? null : (
              <span>
                · {projectRow.startedAt === null ? "do " : ""}
                {projectEndedAt.toLocaleDateString("pl-PL")}
              </span>
            )}
          </p>
        </div>
        <div className="flex flex-col gap-2 min-[360px]:flex-row sm:flex-row">
          {canSeeBudget ? (
            <Button asChild variant="outline">
              <Link href={`/projects/${projectRow.slug}/budget`}>
                <Wallet />
                Budżet
              </Link>
            </Button>
          ) : null}
          {canManage ? (
            <Button asChild variant="outline">
              <Link
                href={`/projects/${projectRow.slug}/edit`}
                transitionTypes={["nav-forward"]}
              >
                <Pencil />
                Edytuj
              </Link>
            </Button>
          ) : null}
          {canWriteProjects ? (
            <DeleteButton
              action={deleteProject.bind(null, projectId)}
              preview={previewDeleteProject.bind(null, projectId)}
              hasAccessProviders={hasAccessProviders}
              confirmMessage={`Na pewno usunąć projekt "${projectRow.name}"? ${articleCount === 0 ? "" : `Razem z nim usuniesz z bazy wiedzy ${declineNumeric(articleCount, "artykuł")}. `}Tej operacji nie można cofnąć.${budgetDeletionNote}`}
            >
              Usuń projekt
            </DeleteButton>
          ) : null}
        </div>
      </div>

      <ProjectLinkPills
        productionUrl={projectRow.productionUrl}
        driveFolderUrl={projectRow.driveFolderUrl}
        projectCardUrl={projectRow.projectCardDriveUrl}
        reportUrl={
          projectRow.status === "completed" ? projectRow.reportDriveUrl : null
        }
        githubProject={
          projectRow.githubProjectUrl === null
            ? null
            : {
                title: projectRow.githubProjectTitle ?? "GitHub Projects",
                url: projectRow.githubProjectUrl,
              }
        }
        repositories={projectRow.repositories.map((repo) => ({
          id: repo.id,
          label: repo.githubRepoFullName,
          status: repo.githubStatus,
        }))}
        projectSlug={projectRow.slug}
        action={
          canWriteProjects && isGithubConfigured() ? (
            <CreateRepositoryDialog
              mode="existing"
              projectId={projectId}
              projectVisibility={projectRow.visibility}
              teams={teamOptions}
              defaultName={projectRow.slug}
              defaultVisibility={defaultRepositoryVisibility(
                projectRow.visibility,
              )}
            />
          ) : null
        }
      />

      {projectRow.status === "completed" ? (
        <ProjectClosingSection
          project={projectRow}
          canManage={canManage}
          canReview={canWriteProjects}
        />
      ) : null}

      <ContributorLeaderboardCard
        weekly={weeklyRanking}
        monthly={monthlyRanking}
        allTime={allTimeRanking}
        includeExternal={projectRow.leaderboardIncludeExternal}
        includeBots={projectRow.leaderboardIncludeBots}
        canAddMembers={canAddMembers}
      />

      {activeProjectRoles.length > 0 ? (
        <Card size="sm">
          <CardHeader>
            <CardTitle>Role projektowe</CardTitle>
          </CardHeader>
          <CardContent>
            <ul className="space-y-2">
              {activeProjectRoles.map((assignment) => (
                <li
                  key={assignment.id}
                  className="rounded-md border p-3 text-sm"
                >
                  <Link
                    href={`/members/${assignment.member.id}`}
                    className="font-medium hover:underline"
                  >
                    {assignment.member.fullName}
                  </Link>
                  <div className="text-muted-foreground">
                    {assignment.roleDefinition.name}
                  </div>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      ) : null}

      <div className="space-y-4">
        <ProjectActivityPanel
          projectId={projectId}
          projectSlug={projectRow.slug}
          canManage={canManage}
          counts={dailyActivity}
          autoSync={canManage ? ingestActivity === "1" : false}
        />
        <Card size="sm">
          <CardHeader>
            <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
              <CardTitle>Ostatnia aktywność</CardTitle>
              {hasMoreActivity ? (
                <Link
                  href={`/projects/${projectRow.slug}/activity`}
                  transitionTypes={["nav-forward"]}
                  className="text-sm hover:underline"
                >
                  Zobacz całą aktywność
                </Link>
              ) : null}
            </div>
          </CardHeader>
          <CardContent>
            <ActivityTimeline
              items={recentActivity.map((event) => ({
                id: event.id,
                type: event.type,
                url: event.url,
                occurredAt: event.occurredAt,
                title: event.title ?? fallbackActivityTitle(event),
                actorName:
                  event.member?.fullName ??
                  event.githubLogin ??
                  event.authorName ??
                  "Nieznany autor",
                actorHref:
                  event.member === null
                    ? undefined
                    : `/members/${event.member.id}`,
                addMemberHref:
                  canAddMembers &&
                  event.member === null &&
                  event.githubLogin !== null
                    ? `/members/new?githubUsername=${encodeURIComponent(event.githubLogin)}`
                    : undefined,
                assignToTeam:
                  canManage &&
                  event.member !== null &&
                  !activeProjectMemberIds.has(event.member.id)
                    ? {
                        assignmentAccess,
                        projectId,
                        memberId: event.member.id,
                        teams: teamOptions,
                        roleDefinitions: projectRoleDefinitions.map((role) => ({
                          id: role.id,
                          name: role.name,
                        })),
                      }
                    : undefined,
                subtitle: event.projectRepository.githubRepoFullName,
              }))}
            />
          </CardContent>
        </Card>
      </div>

      {canManage && unassignedActivityMembers.length > 0 ? (
        <Card size="sm">
          <CardHeader>
            <CardTitle>Kontrybutorzy bez zespołu</CardTitle>
          </CardHeader>
          <CardContent>
            <ul className="space-y-2 text-sm">
              {unassignedActivityMembers.map((memberRow) => (
                <li
                  key={memberRow.id}
                  className="flex items-center justify-between gap-2 rounded-md border p-2"
                >
                  <Link
                    href={`/members/${memberRow.id}`}
                    className="hover:underline"
                  >
                    {memberRow.fullName}
                  </Link>
                  <AssignActivityMemberToTeam
                    assignmentAccess={assignmentAccess}
                    projectId={projectId}
                    memberId={memberRow.id}
                    teams={teamOptions}
                    roleDefinitions={projectRoleDefinitions.map((role) => ({
                      id: role.id,
                      name: role.name,
                    }))}
                  />
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      ) : null}

      {knowledgeViewer === null ? null : (
        <ProjectKnowledgeCard actor={knowledgeViewer} projectId={projectId} />
      )}
      {canManage && currentMember !== null ? (
        <ReadmeCard
          memberId={currentMember.id}
          projectId={projectId}
          autoUpdate={projectRow.readmeAutoUpdate}
        />
      ) : null}

      <Card size="sm">
        <CardHeader>
          <CardTitle>Zespoły</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {projectRow.teams.length === 0 ? (
            <p className="text-muted-foreground text-sm">
              Ten projekt nie ma jeszcze zespołów.
            </p>
          ) : null}
          {projectRow.teams.map((teamRow) => (
            <div key={teamRow.id} className="space-y-2 rounded-md border p-3">
              <h3 className="text-sm font-medium">{teamRow.name}</h3>
              <TeamPanel
                assignmentAccess={assignmentAccess}
                teamId={teamRow.id}
                hasAccessProviders={hasAccessProviders}
                teamName={teamRow.name}
                canManage={false}
                roleDefinitions={projectRoleDefinitions.map((role) => ({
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
                availableMembers={[]}
                projectStartedAt={projectStartDate ?? undefined}
                projectEndedAt={toOptionalFormDate(projectEndedAt) ?? undefined}
              />
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}
