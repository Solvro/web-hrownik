import { asc } from "drizzle-orm";
import { FileUp, UserPlus } from "lucide-react";
import Link from "next/link";

import { MembersTable } from "@/components/members/members-table";
import { Button } from "@/components/ui/button";
import { db } from "@/db";
import { member } from "@/db/schema/members";
import { getVisibleDiscrepancies } from "@/lib/access/discrepancies";
import {
  loadGithubLoginCheck,
  loadGithubMemberWarnings,
} from "@/lib/access/providers/github-warnings";
import {
  countDiscrepancies,
  listIntegrationProviders,
} from "@/lib/access/views";
import { getCurrentMember } from "@/lib/current-member";
import { listActiveMembersWithoutTeam } from "@/lib/members/team-info";
import { can, getMemberPermissions } from "@/lib/permissions";
import { getHigherMemberIds } from "@/lib/roles/authority";

export default async function MembersPage() {
  const currentMember = await getCurrentMember();
  const permissions =
    currentMember === null
      ? null
      : await getMemberPermissions(currentMember.id);

  const canReadIntegrations =
    permissions !== null && can(permissions, "integrations", "read");

  const discrepancies =
    permissions === null || listIntegrationProviders().length === 0
      ? null
      : await getVisibleDiscrepancies(permissions);

  const canWriteMembers =
    permissions !== null && can(permissions, "members", "write");
  // GitHub data comes from the stored scan only: no GitHub API calls here.
  const [members, githubLoginCheck, githubWarnings, withoutTeamIds] =
    await Promise.all([
      db.query.member.findMany({
        orderBy: asc(member.fullName),
        with: {
          roleAssignments: { with: { roleDefinition: true, section: true } },
        },
      }),
      permissions === null ? null : loadGithubLoginCheck(),
      canReadIntegrations
        ? loadGithubMemberWarnings(undefined, {
            discrepancies: discrepancies ?? [],
          })
        : {},
      canWriteMembers ? listActiveMembersWithoutTeam() : undefined,
    ]);

  const bulkEdit =
    currentMember !== null && canWriteMembers
      ? {
          lockedIds: await getHigherMemberIds(
            currentMember.id,
            members.map(({ id }) => id),
          ),
        }
      : undefined;

  return (
    <div className="flex flex-1 flex-col gap-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <h1 className="text-2xl font-semibold">Członkowie</h1>
        {canWriteMembers ? (
          <div className="flex flex-col gap-2 sm:flex-row">
            <Button asChild variant="outline" className="w-full sm:w-auto">
              <Link href="/members/import">
                <FileUp />
                Importuj z pliku
              </Link>
            </Button>
            <Button asChild className="w-full sm:w-auto">
              <Link href="/members/new">
                <UserPlus />
                Dodaj członka
              </Link>
            </Button>
          </div>
        ) : null}
      </div>

      <MembersTable
        bulkEdit={bulkEdit}
        accessDiscrepancies={
          discrepancies === null
            ? undefined
            : countDiscrepancies(discrepancies).byMember
        }
        withoutTeamIds={withoutTeamIds}
        githubLoginCheck={githubLoginCheck}
        githubWarnings={githubWarnings}
        members={members.map((memberRow) => ({
          id: memberRow.id,
          fullName: memberRow.fullName,
          studentIndex: memberRow.studentIndex,
          githubUsername: memberRow.githubUsername,
          status: memberRow.status,
          sections: activeSectionMemberships(memberRow.roleAssignments),
          roles: memberRow.roleAssignments.map((assignment) => ({
            id: assignment.roleDefinition.id,
            name: assignment.roleDefinition.name,
          })),
        }))}
      />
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
