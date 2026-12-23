import { asc, eq } from "drizzle-orm";
import { notFound } from "next/navigation";

import { MemberForm } from "@/components/members/member-form";
import { PageNavigation } from "@/components/page-navigation";
import { db } from "@/db";
import { boardTerm } from "@/db/schema/boards";
import { member, memberHrNote } from "@/db/schema/members";
import { roleDefinition } from "@/db/schema/roles";
import { section } from "@/db/schema/sections";
import { getCurrentMember } from "@/lib/current-member";
import { toFormDate } from "@/lib/form-dates";
import { getUniversityInfoOptions } from "@/lib/integrations/topwr";
import {
  can,
  canEditOwnProfile,
  getMemberPermissions,
} from "@/lib/permissions";
import {
  isMemberFormRole,
  roleRowsVersion,
} from "@/lib/roles/assignment-version";
import {
  getMemberChangeAccess,
  getRoleAssignmentAccess,
} from "@/lib/roles/authority";
import { studyYearOptions } from "@/lib/schemas/members";

export default async function EditMemberPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;

  const profile = await db.query.member.findFirst({
    where: eq(member.id, id),
    with: {
      emails: true,
      roleAssignments: { with: { roleDefinition: true, section: true } },
    },
  });
  if (profile === undefined) {
    notFound();
  }

  const currentMember = await getCurrentMember();
  const permissions =
    currentMember === null
      ? null
      : await getMemberPermissions(currentMember.id);
  const fullAccess =
    permissions !== null && can(permissions, "members", "write");
  const isSelf = permissions !== null && canEditOwnProfile(permissions, id);

  if (!fullAccess && !isSelf) {
    return (
      <p className="text-muted-foreground">
        Brak uprawnień do edycji tego profilu.
      </p>
    );
  }

  const changeAccess = await getMemberChangeAccess(currentMember?.id, id);
  if (!changeAccess.allowed) {
    return <p className="text-muted-foreground">{changeAccess.reason}</p>;
  }

  const hrNote = fullAccess
    ? await db.query.memberHrNote.findFirst({
        where: eq(memberHrNote.memberId, id),
      })
    : undefined;

  const [
    sections,
    roleDefinitions,
    boardTerms,
    members,
    universityInfoOptions,
  ] = fullAccess
    ? await Promise.all([
        db.query.section.findMany({ orderBy: asc(section.name) }),
        db.query.roleDefinition.findMany({
          orderBy: asc(roleDefinition.name),
        }),
        db.query.boardTerm.findMany({ orderBy: asc(boardTerm.startsAt) }),
        db.query.member.findMany({ orderBy: asc(member.fullName) }),
        getUniversityInfoOptions(),
      ])
    : [[], [], [], [], await getUniversityInfoOptions()];

  const assignmentAccess = await getRoleAssignmentAccess(currentMember?.id, {
    memberId: id,
  });

  return (
    <div className="space-y-6">
      <PageNavigation
        items={[
          { href: "/members", label: "Członkowie" },
          { href: `/members/${id}`, label: profile.fullName },
          { href: `/members/${id}/edit`, label: "Edycja" },
        ]}
      />
      <h1 className="text-2xl font-semibold break-words">
        Edytuj: {profile.fullName}
      </h1>
      <MemberForm
        assignmentAccess={assignmentAccess}
        mode="edit"
        memberId={id}
        fullAccess={fullAccess}
        isOwnProfile={currentMember?.id === id}
        sections={sections}
        roleDefinitions={roleDefinitions}
        boardTerms={boardTerms}
        memberOptions={members}
        universityInfoOptions={universityInfoOptions}
        defaultValues={{
          fullName: profile.fullName,
          parentId: profile.parentId ?? "",
          githubUsername: profile.githubUsername ?? "",
          discordHandleHint: profile.discordHandleHint ?? "",
          facebookUrl: profile.facebookUrl ?? "",
          linkedinUrl: profile.linkedinUrl ?? "",
          instagramUrl: profile.instagramUrl ?? "",
          websiteUrl: profile.websiteUrl ?? "",
          photoUrl: profile.photoUrl ?? "",
          studentIndex: profile.studentIndex ?? "",
          studyDepartment: profile.studyDepartment ?? "",
          studyField: profile.studyField ?? "",
          studyYear: toStudyYearInput(profile.studyYear),
          bio: profile.bio ?? "",
          hrNotes: hrNote?.content ?? "",
          status: profile.status,
          showOnWebsite: profile.showOnWebsite,
          emails: profile.emails.map((email) => ({
            email: email.email,
            kind: email.kind,
          })),
          loadedUpdatedAt: profile.updatedAt.toISOString(),
          roleAssignmentsVersion: roleRowsVersion(
            profile.roleAssignments.filter((assignment) =>
              isMemberFormRole(assignment),
            ),
          ),
          roleAssignments: profile.roleAssignments
            .filter((assignment) => isMemberFormRole(assignment))
            .map((assignment) => ({
              roleDefinitionId: assignment.roleDefinitionId,
              boardTermId: assignment.boardTermId ?? undefined,
              sectionId: assignment.sectionId ?? undefined,
              projectId: assignment.projectId ?? undefined,
              startedAt: toFormDate(assignment.startedAt),
              endedAt:
                assignment.endedAt === null
                  ? ""
                  : toFormDate(assignment.endedAt),
            })),
        }}
      />
    </div>
  );
}

function toStudyYearInput(value: string | null) {
  return studyYearOptions.find((option) => option === value) ?? "";
}
