import { and, asc, desc, eq } from "drizzle-orm";
import { Pencil } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";

import { deleteMember, previewDeleteMember } from "@/actions/members";
import { MemberAccessCard } from "@/components/access/member-access-card";
import { ActivityTimeline } from "@/components/activity-timeline";
import { DeleteButton } from "@/components/delete-button";
import { GithubConnectCard } from "@/components/github/github-connect-card";
import { GithubLinkNotice } from "@/components/github/github-link-notice";
import { MemberAttendanceCard } from "@/components/meetings/member-attendance-card";
import { MemberActivityCard } from "@/components/members/member-activity-card";
import { MemberContactPills } from "@/components/members/member-contact-pills";
import { RoleManager } from "@/components/members/role-manager";
import { PageNavigation } from "@/components/page-navigation";
import { MemberStatusBadge } from "@/components/status-badge";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { DisabledReason } from "@/components/ui/disabled-reason";
import { db } from "@/db";
import { accessLinkRequest, externalAccount } from "@/db/schema/access";
import { boardTerm } from "@/db/schema/boards";
import { githubActivityEvent } from "@/db/schema/github";
import { member, memberHrNote } from "@/db/schema/members";
import { roleAssignment, roleDefinition } from "@/db/schema/roles";
import { section } from "@/db/schema/sections";
import { loadGithubMemberWarnings } from "@/lib/access/providers/github-warnings";
import { getMemberAccess, listIntegrationProviders } from "@/lib/access/views";
import { loadActor } from "@/lib/actor";
import { getCurrentMember } from "@/lib/current-member";
import { isGithubOAuthConfigured } from "@/lib/github-oauth";
import {
  fallbackActivityTitle,
  getMemberDailyActivity,
} from "@/lib/integrations/github-activity";
import { getMemberAttendanceHistory } from "@/lib/meetings/queries";
import { buildProjectHistory } from "@/lib/members/project-history";
import { listActiveMembersWithoutTeam } from "@/lib/members/team-info";
import {
  can,
  canEditOwnProfile,
  getMemberPermissions,
} from "@/lib/permissions";
import {
  getMemberChangeAccess,
  getRoleAssignmentAccess,
} from "@/lib/roles/authority";

const RECENT_ACTIVITY_PREVIEW_LIMIT = 5;

export default async function MemberProfilePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ github?: string }>;
}) {
  const hasAccessProviders = listIntegrationProviders().length > 0;
  const { id } = await params;
  const { github: githubResult } = await searchParams;

  const profile = await db.query.member.findFirst({
    where: eq(member.id, id),
    with: {
      emails: true,
      teamMemberships: {
        with: { team: { with: { project: true } }, roleDefinition: true },
      },
      parent: true,
    },
  });
  if (profile === undefined) {
    notFound();
  }

  const roleAssignments = await db.query.roleAssignment.findMany({
    where: eq(roleAssignment.memberId, id),
    orderBy: desc(roleAssignment.startedAt),
    with: {
      roleDefinition: true,
      boardTerm: true,
      section: true,
      project: true,
    },
  });
  const roles = roleAssignments.filter(
    (assignment) =>
      assignment.roleDefinition.scope !== "project" &&
      assignment.roleDefinition.scope !== "project_team",
  );
  const activeSections = activeSectionMemberships(roleAssignments);
  const projectHistory = buildProjectHistory(
    profile.teamMemberships,
    roleAssignments,
  );

  const activityEvents = await db.query.githubActivityEvent.findMany({
    where: eq(githubActivityEvent.memberId, id),
    orderBy: desc(githubActivityEvent.occurredAt),
    limit: RECENT_ACTIVITY_PREVIEW_LIMIT + 1,
    with: { project: true, projectRepository: true },
  });
  const hasMoreActivity = activityEvents.length > RECENT_ACTIVITY_PREVIEW_LIMIT;
  const recentActivity = activityEvents.slice(0, RECENT_ACTIVITY_PREVIEW_LIMIT);
  const dailyActivity = await getMemberDailyActivity(id);

  const currentMember = await getCurrentMember();
  const permissions =
    currentMember === null
      ? null
      : await getMemberPermissions(currentMember.id);
  const allGithubWarnings = await loadGithubMemberWarnings(id, {
    teams:
      permissions !== null &&
      (permissions.memberId === id || can(permissions, "integrations", "read")),
  });
  const githubWarnings = allGithubWarnings[id] ?? [];
  const canManageMembers =
    permissions !== null && can(permissions, "members", "write");
  const canEdit =
    canManageMembers ||
    (permissions !== null && canEditOwnProfile(permissions, id));
  const canManageRoles =
    permissions !== null && can(permissions, "roles", "write");
  const changeAccess = await getMemberChangeAccess(currentMember?.id, id);
  const canViewHrNotes = canManageMembers;
  const hrNote = canViewHrNotes
    ? await db.query.memberHrNote.findFirst({
        where: eq(memberHrNote.memberId, id),
      })
    : undefined;

  const [roleDefinitions, boardTerms, sections] = canManageRoles
    ? await Promise.all([
        db.query.roleDefinition.findMany({ orderBy: asc(roleDefinition.name) }),
        db.query.boardTerm.findMany({ orderBy: asc(boardTerm.startsAt) }),
        db.query.section.findMany({ orderBy: asc(section.name) }),
      ])
    : [[], [], []];

  // Only for board readers of meetings and the person themselves.
  const canSeeAttendance =
    permissions !== null &&
    (can(permissions, "meetings", "read") || permissions.memberId === id);
  const attendance =
    currentMember !== null && canSeeAttendance
      ? await getMemberAttendanceHistory(
          await loadActor(currentMember.id, "ui"),
          id,
        )
      : null;

  const memberAccess =
    permissions === null ? [] : await getMemberAccess(id, permissions);
  const canActOnAccess =
    permissions !== null &&
    memberAccess.length > 0 &&
    (can(permissions, "integrations", "write") ||
      permissions.leadProjectIds.length > 0);

  const initials = profile.fullName
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0])
    .join("")
    .toUpperCase();

  // The linked account is the real identity; the stored name is only a hint.
  const discordAccount = await db.query.externalAccount.findFirst({
    where: and(
      eq(externalAccount.provider, "discord"),
      eq(externalAccount.memberId, id),
    ),
    columns: { handle: true },
  });

  const isOwnProfile = currentMember?.id === id;
  const withoutTeam =
    canManageMembers || isOwnProfile
      ? await listActiveMembersWithoutTeam(db, [id])
      : [];
  const showNoTeamNote = withoutTeam.length > 0;
  const showGithubConnect = isOwnProfile && isGithubOAuthConfigured();
  const [githubAccount, pendingGithubRequest] = showGithubConnect
    ? await Promise.all([
        db.query.externalAccount.findFirst({
          where: and(
            eq(externalAccount.provider, "github"),
            eq(externalAccount.memberId, id),
          ),
          columns: { handle: true },
        }),
        db.query.accessLinkRequest.findFirst({
          where: and(
            eq(accessLinkRequest.memberId, id),
            eq(accessLinkRequest.provider, "github"),
            eq(accessLinkRequest.status, "pending"),
          ),
          columns: { handle: true },
        }),
      ])
    : [undefined, undefined];

  const assignmentAccess = await getRoleAssignmentAccess(currentMember?.id, {
    memberId: id,
  });

  return (
    <div className="max-w-5xl space-y-8">
      <PageNavigation
        items={[
          { href: "/members", label: "Członkowie" },
          { href: `/members/${id}`, label: profile.fullName },
        ]}
      />
      <GithubLinkNotice result={isOwnProfile ? githubResult : undefined} />
      {githubWarnings.length > 0 ? (
        <div className="border-warning/40 bg-warning/10 space-y-1 rounded-md border p-3 text-sm">
          <p className="font-medium">GitHub</p>
          {githubWarnings.map((warning) => (
            <p key={warning}>{warning}</p>
          ))}
        </div>
      ) : null}

      {showNoTeamNote ? (
        <div className="bg-muted text-muted-foreground rounded-md p-3 text-sm">
          Ta osoba jest aktywna, ale nie należy do żadnego zespołu projektowego.
          To tylko informacja: nie zmienia statusu ani dostępów.
        </div>
      ) : null}

      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex min-w-0 items-start gap-3">
          <Avatar className="size-15 sm:size-20">
            {profile.photoUrl === null ? null : (
              <AvatarImage src={profile.photoUrl} alt={profile.fullName} />
            )}
            <AvatarFallback className="text-lg">{initials}</AvatarFallback>
          </Avatar>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-2xl font-semibold wrap-break-word">
                {profile.fullName}
              </h1>
              <MemberStatusBadge status={profile.status} />
            </div>
            {profile.bio !== null && (
              <p className="text-muted-foreground">{profile.bio}</p>
            )}
          </div>
        </div>
        <div className="flex flex-col gap-2 min-[360px]:flex-row sm:flex-row">
          {canEdit ? (
            <DisabledReason decision={changeAccess}>
              {changeAccess.allowed ? (
                <Button asChild variant="outline">
                  <Link href={`/members/${id}/edit`}>
                    <Pencil aria-hidden="true" data-icon="inline-start" />
                    Edytuj
                  </Link>
                </Button>
              ) : (
                <Button type="button" variant="outline" disabled>
                  <Pencil aria-hidden="true" data-icon="inline-start" />
                  Edytuj
                </Button>
              )}
            </DisabledReason>
          ) : null}
          {canManageMembers ? (
            <DisabledReason decision={changeAccess}>
              <DeleteButton
                action={deleteMember.bind(null, id)}
                preview={previewDeleteMember.bind(null, id)}
                hasAccessProviders={hasAccessProviders}
                confirmMessage={`Na pewno usunąć ${profile.fullName}? Tej operacji nie można cofnąć.`}
                disabled={!changeAccess.allowed}
              >
                Usuń członka
              </DeleteButton>
            </DisabledReason>
          ) : null}
        </div>
      </div>

      <MemberContactPills
        githubUsername={profile.githubUsername}
        discordHandleHint={discordAccount?.handle ?? profile.discordHandleHint}
        facebookUrl={profile.facebookUrl}
        linkedinUrl={profile.linkedinUrl}
        instagramUrl={profile.instagramUrl}
        websiteUrl={profile.websiteUrl}
      />

      <Card size="sm">
        <CardHeader>
          <CardTitle>Profil</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <dl className="text-sm">
            <Row label="Indeks" value={profile.studentIndex} />
            <Row label="Wydział" value={profile.studyDepartment} />
            <Row label="Kierunek" value={profile.studyField} />
            <Row label="Rok" value={profile.studyYear} />
            {profile.parent === null ? null : (
              <Row
                label="Rodzic"
                value={
                  <Link
                    href={`/members/${profile.parent.id}`}
                    className="hover:underline"
                  >
                    {profile.parent.fullName}
                  </Link>
                }
              />
            )}
          </dl>
          {activeSections.length > 0 ? (
            <div className="flex flex-wrap gap-1">
              {activeSections.map((sectionRow) => (
                <Badge key={sectionRow.id} variant="outline">
                  {sectionRow.name}
                </Badge>
              ))}
            </div>
          ) : null}
        </CardContent>
      </Card>

      <Card size="sm">
        <CardHeader>
          <CardTitle>Adresy e-mail</CardTitle>
        </CardHeader>
        <CardContent>
          <ul className="space-y-1 text-sm">
            {profile.emails.map((email) => (
              <li key={email.id} className="flex items-center gap-2">
                {email.email}
                <Badge variant="outline">
                  {email.kind === "login" ? "logowanie" : "powiadomienia"}
                </Badge>
              </li>
            ))}
          </ul>
        </CardContent>
      </Card>

      {canViewHrNotes ? (
        <Card size="sm">
          <CardHeader>
            <CardTitle>Notatki HR</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-muted-foreground text-sm whitespace-pre-wrap">
              {hrNote?.content ?? "—"}
            </p>
          </CardContent>
        </Card>
      ) : null}

      {showGithubConnect ? (
        <GithubConnectCard
          linkedHandle={githubAccount?.handle ?? null}
          pendingHandle={pendingGithubRequest?.handle ?? null}
        />
      ) : null}

      <MemberAccessCard
        memberId={id}
        providers={memberAccess}
        canAct={canActOnAccess}
        canReadHistory={
          permissions !== null && can(permissions, "integrations", "read")
        }
        canLink={
          permissions !== null && can(permissions, "integrations", "write")
        }
      />

      <MemberActivityCard counts={dailyActivity} />

      <Card size="sm">
        <CardHeader>
          <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
            <CardTitle>Ostatnia aktywność</CardTitle>
            {hasMoreActivity ? (
              <Link
                href={`/members/${id}/activity`}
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
              subtitle: `${event.project.name} · ${event.projectRepository.githubRepoFullName}`,
            }))}
          />
        </CardContent>
      </Card>

      {canManageRoles ? (
        <Card size="sm">
          <CardHeader>
            <CardTitle>Zarządzaj rolami</CardTitle>
          </CardHeader>
          <CardContent>
            <RoleManager
              assignmentAccess={assignmentAccess}
              memberAccess={changeAccess}
              memberId={id}
              activeRoles={roles
                .filter((assignment) => assignment.endedAt === null)
                .map((assignment) => ({
                  id: assignment.id,
                  roleDefinitionId: assignment.roleDefinitionId,
                  boardTermId: assignment.boardTermId,
                  roleDefinitionName: assignment.roleDefinition.name,
                  targetLabel:
                    assignment.section?.name ??
                    assignment.project?.name ??
                    assignment.boardTerm?.name ??
                    null,
                }))}
              roleDefinitions={roleDefinitions}
              boardTerms={boardTerms}
              sections={sections}
            />
          </CardContent>
        </Card>
      ) : null}

      {attendance === null ? null : <MemberAttendanceCard rows={attendance} />}

      <Card size="sm">
        <CardHeader>
          <CardTitle>Projekty</CardTitle>
        </CardHeader>
        <CardContent>
          <ul className="space-y-2">
            {projectHistory.map((entry) => (
              <li key={entry.id} className="rounded-md border p-3 text-sm">
                <div className="font-medium">
                  <Link
                    href={`/projects/${entry.projectSlug}`}
                    transitionTypes={["nav-forward"]}
                    className="hover:underline"
                  >
                    {entry.projectName}
                  </Link>
                </div>
                <div className="text-muted-foreground">
                  {entry.teamName === null
                    ? entry.roleName
                    : `${entry.teamName} · ${entry.roleName}`}
                </div>
                <div className="text-muted-foreground text-xs">
                  {entry.startedAt.toLocaleDateString("pl-PL")} –{" "}
                  {entry.endedAt === null
                    ? "obecnie"
                    : entry.endedAt.toLocaleDateString("pl-PL")}
                </div>
              </li>
            ))}
            {projectHistory.length === 0 ? (
              <li className="text-muted-foreground text-sm">Brak projektów</li>
            ) : null}
          </ul>
        </CardContent>
      </Card>

      <Card size="sm">
        <CardHeader>
          <CardTitle>Historia ról organizacyjnych</CardTitle>
        </CardHeader>
        <CardContent>
          <ul className="space-y-2">
            {roles.map((assignment) => (
              <li key={assignment.id} className="rounded-md border p-3 text-sm">
                <div className="font-medium">
                  {assignment.roleDefinition.name}
                </div>
                <div className="text-muted-foreground">
                  {assignment.section === null ? null : (
                    <Link
                      href={`/sections/${assignment.section.id}`}
                      className="hover:underline"
                    >
                      {assignment.section.name}
                    </Link>
                  )}
                  {assignment.project === null ? null : (
                    <Link
                      href={`/projects/${assignment.project.slug}`}
                      transitionTypes={["nav-forward"]}
                      className="hover:underline"
                    >
                      {assignment.project.name}
                    </Link>
                  )}
                  {assignment.boardTerm === null
                    ? null
                    : assignment.boardTerm.name}
                  {assignment.section === null &&
                  assignment.project === null &&
                  assignment.boardTerm === null
                    ? "Zarząd bez kadencji"
                    : null}
                </div>
                <div className="text-muted-foreground text-xs">
                  {assignment.startedAt.toLocaleDateString("pl-PL")} –{" "}
                  {assignment.endedAt === null
                    ? "obecnie"
                    : assignment.endedAt.toLocaleDateString("pl-PL")}
                </div>
              </li>
            ))}
          </ul>
        </CardContent>
      </Card>
    </div>
  );
}

function activeSectionMemberships(
  assignments: {
    endedAt: Date | null;
    roleDefinition: { scope: string };
    section: { id: string; name: string } | null;
  }[],
) {
  const sections = new Map<string, { id: string; name: string }>();
  for (const assignment of assignments) {
    if (
      assignment.endedAt === null &&
      assignment.roleDefinition.scope === "section" &&
      assignment.section !== null
    ) {
      sections.set(assignment.section.id, assignment.section);
    }
  }
  return [...sections.values()];
}

function Row({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="flex justify-between border-b py-1.5 last:border-0">
      <dt className="text-muted-foreground">{label}</dt>
      <dd>{value ?? "—"}</dd>
    </div>
  );
}
