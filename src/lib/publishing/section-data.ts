import { and, asc, eq, inArray, isNull, ne } from "drizzle-orm";

import { db } from "@/db";
import { externalAccount } from "@/db/schema/access";
import { member } from "@/db/schema/members";
import { project, team, teamMember } from "@/db/schema/projects";
import { roleAssignment } from "@/db/schema/roles";
import { sortBoardAssignments } from "@/lib/boards/sort-board-members";
import { githubUsernamePattern } from "@/lib/member-import/normalize";

import type { PublicProject, SectionPerson, TeamSection } from "./render";

interface MemberRow {
  id: string;
  fullName: string;
  status: string;
  showOnWebsite: boolean;
  githubUsername: string | null;
}

const memberColumns = {
  id: true,
  fullName: true,
  status: true,
  showOnWebsite: true,
  githubUsername: true,
} as const;

async function linkedLogins(
  memberIds: readonly string[],
): Promise<Map<string, string>> {
  if (memberIds.length === 0) {
    return new Map();
  }
  const accounts = await db.query.externalAccount.findMany({
    columns: { memberId: true, handle: true },
    where: and(
      eq(externalAccount.provider, "github"),
      inArray(externalAccount.memberId, [...memberIds]),
    ),
  });
  return new Map(
    accounts.flatMap(({ memberId, handle }) =>
      memberId === null || handle === null ? [] : [[memberId, handle]],
    ),
  );
}

/**
 * One entry per person, without those who left the club. Without consent only
 * a linked account may be shown, never a login typed into the profile.
 */
async function toPeople(
  rows: readonly { member: MemberRow; role?: string }[],
): Promise<SectionPerson[]> {
  const logins = await linkedLogins([
    ...new Set(rows.map((row) => row.member.id)),
  ]);
  const people = new Map<string, SectionPerson>();
  for (const { member: row, role } of rows) {
    if (row.status === "inactive") {
      continue;
    }
    const login =
      logins.get(row.id) ?? (row.showOnWebsite ? row.githubUsername : null);
    const person = people.get(row.id) ?? {
      memberId: row.id,
      fullName: row.fullName,
      consent: row.showOnWebsite,
      login: login !== null && githubUsernamePattern.test(login) ? login : null,
      roles: [],
    };
    if (role !== undefined && !person.roles.includes(role)) {
      person.roles.push(role);
    }
    people.set(row.id, person);
  }
  return [...people.values()];
}

/**
 * A public repository of a project that isn't public names only people who
 * agreed to it: even a login would tell who works on it.
 */
export async function loadTeamSection(
  projectId: string,
  { repositoryPrivate }: { repositoryPrivate: boolean },
): Promise<TeamSection & { consentedOnly: boolean }> {
  const row = await db.query.project.findFirst({
    columns: { status: true, visibility: true },
    where: eq(project.id, projectId),
    with: {
      teams: {
        columns: { name: true },
        orderBy: asc(team.name),
        with: {
          members: {
            columns: {},
            where: isNull(teamMember.leftAt),
            orderBy: asc(teamMember.joinedAt),
            with: {
              member: { columns: memberColumns },
              roleDefinition: { columns: { name: true } },
            },
          },
        },
      },
    },
  });
  const consentedOnly = !repositoryPrivate && row?.visibility !== "public";
  return {
    consentedOnly,
    completed: row?.status === "completed",
    teams: await Promise.all(
      (row?.teams ?? []).map(async ({ name, members }) => ({
        name,
        members: await toPeople(
          members
            .filter(
              (membership) => !consentedOnly || membership.member.showOnWebsite,
            )
            .map((membership) => ({
              member: membership.member,
              role: membership.roleDefinition.name,
            })),
        ),
      })),
    ),
  };
}

export async function loadBoardSection(): Promise<{
  term: string | null;
  people: SectionPerson[];
}> {
  const settings = await db.query.boardSettings.findFirst({
    columns: {},
    with: {
      activeBoardTerm: {
        columns: { name: true },
        with: {
          roleAssignments: {
            columns: {},
            where: isNull(roleAssignment.endedAt),
            with: {
              member: { columns: memberColumns },
              roleDefinition: { columns: { name: true, scope: true } },
            },
          },
        },
      },
    },
  });
  const term = settings?.activeBoardTerm ?? null;
  const assignments = sortBoardAssignments(
    (term?.roleAssignments ?? []).filter(
      (assignment) => assignment.roleDefinition.scope === "board",
    ),
  );
  return {
    term: term?.name ?? null,
    people: await toPeople(
      assignments.map((assignment) => ({
        member: assignment.member,
        role: assignment.roleDefinition.name,
      })),
    ),
  };
}

/** Public projects that are running or finished. */
export async function loadProjectsSection(): Promise<PublicProject[]> {
  const rows = await db.query.project.findMany({
    columns: { name: true, productionUrl: true, status: true },
    where: and(
      eq(project.visibility, "public"),
      ne(project.status, "suspended"),
    ),
    orderBy: asc(project.name),
  });
  return rows.map((row) => ({
    name: row.name,
    url: row.productionUrl,
    completed: row.status === "completed",
  }));
}

/**
 * The club's internal list, only for a private repository: everyone who
 * hasn't left, by name, whatever they agreed to publish.
 */
export async function loadMembersSection(): Promise<SectionPerson[]> {
  const rows = await db.query.member.findMany({
    columns: memberColumns,
    where: ne(member.status, "inactive"),
  });
  const people = await toPeople(
    rows.map((row) => ({ member: { ...row, showOnWebsite: true } })),
  );
  return people;
}
