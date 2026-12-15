import { asc, desc, eq } from "drizzle-orm";
import { notFound } from "next/navigation";

import { ActivityTimeline } from "@/components/activity-timeline";
import { PageNavigation } from "@/components/page-navigation";
import { db } from "@/db";
import { githubActivityEvent } from "@/db/schema/github";
import { project } from "@/db/schema/projects";
import { roleDefinition } from "@/db/schema/roles";
import { getCurrentMember } from "@/lib/current-member";
import { fallbackActivityTitle } from "@/lib/integrations/github-activity";
import { can, canManageProject, getMemberPermissions } from "@/lib/permissions";
import { getRoleAssignmentAccess } from "@/lib/roles/authority";

const ACTIVITY_LIMIT = 200;

export default async function ProjectActivityPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id: slug } = await params;

  const projectRow = await db.query.project.findFirst({
    where: eq(project.slug, slug),
    columns: { id: true, name: true, slug: true },
    with: { teams: { with: { members: true } } },
  });
  if (projectRow === undefined) {
    notFound();
  }

  const activityEvents = await db.query.githubActivityEvent.findMany({
    where: eq(githubActivityEvent.projectId, projectRow.id),
    orderBy: desc(githubActivityEvent.occurredAt),
    limit: ACTIVITY_LIMIT,
    with: { member: true, projectRepository: true },
  });
  const currentMember = await getCurrentMember();
  const permissions =
    currentMember === null
      ? null
      : await getMemberPermissions(currentMember.id);
  const canAddMembers =
    permissions !== null && can(permissions, "members", "write");
  const canManage =
    permissions !== null && canManageProject(permissions, projectRow.id);
  const teamOptions = projectRow.teams.map((teamRow) => ({
    id: teamRow.id,
    name: teamRow.name,
  }));
  const projectRoleDefinitions = canManage
    ? await db.query.roleDefinition.findMany({
        where: eq(roleDefinition.scope, "project_team"),
        orderBy: asc(roleDefinition.name),
      })
    : [];
  const activeProjectMemberIds = new Set(
    projectRow.teams.flatMap((teamRow) =>
      teamRow.members
        .filter((teamMembership) => teamMembership.leftAt === null)
        .map((teamMembership) => teamMembership.memberId),
    ),
  );

  const assignmentAccess = await getRoleAssignmentAccess(currentMember?.id, {
    projectId: projectRow.id,
  });

  return (
    <div className="max-w-3xl space-y-4">
      <PageNavigation
        items={[
          { href: "/projects", label: "Projekty" },
          { href: `/projects/${projectRow.slug}`, label: projectRow.name },
          { href: `/projects/${projectRow.slug}/activity`, label: "Aktywność" },
        ]}
      />
      <div>
        <h1 className="text-2xl font-semibold">Aktywność</h1>
      </div>
      <ActivityTimeline
        items={activityEvents.map((event) => ({
          id: event.id,
          type: event.type,
          url: event.url,
          occurredAt: event.occurredAt,
          title: event.title ?? fallbackActivityTitle(event),
          subtitle: event.projectRepository.githubRepoFullName,
          actorName:
            event.member?.fullName ??
            event.githubLogin ??
            event.authorName ??
            "Nieznany autor",
          actorHref:
            event.member === null ? undefined : `/members/${event.member.id}`,
          addMemberHref:
            canAddMembers && event.member === null && event.githubLogin !== null
              ? `/members/new?githubUsername=${encodeURIComponent(event.githubLogin)}`
              : undefined,
          assignToTeam:
            canManage &&
            event.member !== null &&
            !activeProjectMemberIds.has(event.member.id)
              ? {
                  assignmentAccess,
                  projectId: projectRow.id,
                  memberId: event.member.id,
                  teams: teamOptions,
                  roleDefinitions: projectRoleDefinitions.map((role) => ({
                    id: role.id,
                    name: role.name,
                  })),
                }
              : undefined,
        }))}
      />
    </div>
  );
}
