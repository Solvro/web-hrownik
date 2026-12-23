import { asc } from "drizzle-orm";

import { MemberForm } from "@/components/members/member-form";
import { db } from "@/db";
import { boardTerm } from "@/db/schema/boards";
import { member } from "@/db/schema/members";
import { roleDefinition } from "@/db/schema/roles";
import { section } from "@/db/schema/sections";
import { listIntegrationProviders } from "@/lib/access/views";
import { getCurrentMember } from "@/lib/current-member";
import { getGithubUserProfile } from "@/lib/integrations/github";
import { getUniversityInfoOptions } from "@/lib/integrations/topwr";
import { can, getMemberPermissions } from "@/lib/permissions";
import { getRoleAssignmentAccess } from "@/lib/roles/authority";
import type { MemberFormInput } from "@/lib/schemas/members";

const emptyValues: MemberFormInput = {
  fullName: "",
  parentId: "",
  githubUsername: "",
  discordHandleHint: "",
  facebookUrl: "",
  linkedinUrl: "",
  instagramUrl: "",
  websiteUrl: "",
  photoUrl: "",
  studentIndex: "",
  studyDepartment: "",
  studyField: "",
  studyYear: "",
  bio: "",
  hrNotes: "",
  status: "new",
  discordAccountId: "",
  showOnWebsite: false,
  emails: [{ email: "", kind: "login" }],
  roleAssignments: [],
};

export default async function NewMemberPage({
  searchParams,
}: {
  searchParams: Promise<{ githubUsername?: string; fullName?: string }>;
}) {
  const { githubUsername, fullName } = await searchParams;
  const currentMember = await getCurrentMember();
  const permissions =
    currentMember === null
      ? null
      : await getMemberPermissions(currentMember.id);

  if (permissions === null || !can(permissions, "members", "write")) {
    return (
      <p className="text-muted-foreground">
        Tylko zarząd może dodawać nowych członków.
      </p>
    );
  }

  const [
    sections,
    roleDefinitions,
    boardTerms,
    members,
    universityInfoOptions,
  ] = await Promise.all([
    db.query.section.findMany({ orderBy: asc(section.name) }),
    db.query.roleDefinition.findMany({ orderBy: asc(roleDefinition.name) }),
    db.query.boardTerm.findMany({ orderBy: asc(boardTerm.startsAt) }),
    db.query.member.findMany({ orderBy: asc(member.fullName) }),
    getUniversityInfoOptions(),
  ]);
  const githubProfile =
    githubUsername === undefined || fullName !== undefined
      ? null
      : await getGithubUserProfile(githubUsername);
  const defaultValues: MemberFormInput = {
    ...emptyValues,
    githubUsername: githubProfile?.login ?? githubUsername ?? "",
    fullName: fullName ?? githubProfile?.name ?? "",
  };

  const assignmentAccess = await getRoleAssignmentAccess(currentMember?.id);

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold">Dodaj członka</h1>
      <MemberForm
        assignmentAccess={assignmentAccess}
        mode="create"
        fullAccess
        discordLookup={listIntegrationProviders().some(
          ({ key }) => key === "discord",
        )}
        sections={sections}
        roleDefinitions={roleDefinitions}
        boardTerms={boardTerms}
        memberOptions={members}
        universityInfoOptions={universityInfoOptions}
        defaultValues={defaultValues}
      />
    </div>
  );
}
