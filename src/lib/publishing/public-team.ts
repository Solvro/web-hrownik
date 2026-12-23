import { and, asc, eq, isNotNull, isNull } from "drizzle-orm";

import { db } from "@/db";
import { project, team, teamMember } from "@/db/schema/projects";
import { roleAssignment } from "@/db/schema/roles";
import { section } from "@/db/schema/sections";
import { sortBoardAssignments } from "@/lib/boards/sort-board-members";
import { githubUsernamePattern } from "@/lib/member-import/normalize";

/*
 * Everything this module returns is world-readable. Columns are selected and
 * copied by name, so a new column is never published by accident.
 */

const publicMemberColumns = {
  id: true,
  fullName: true,
  status: true,
  showOnWebsite: true,
  photoUrl: true,
  bio: true,
  githubUsername: true,
  linkedinUrl: true,
  websiteUrl: true,
  facebookUrl: true,
  instagramUrl: true,
} as const;

interface MemberRow {
  id: string;
  fullName: string;
  status: string;
  showOnWebsite: boolean;
  photoUrl: string | null;
  bio: string | null;
  githubUsername: string | null;
  linkedinUrl: string | null;
  websiteUrl: string | null;
  facebookUrl: string | null;
  instagramUrl: string | null;
}

export interface PublicPerson {
  fullName: string;
  photoUrl: string | null;
  bio: string | null;
  githubUsername: string | null;
  linkedinUrl: string | null;
  websiteUrl: string | null;
  facebookUrl: string | null;
  instagramUrl: string | null;
  roles: string[];
}

export interface PublicTeam {
  board: { term: string; members: PublicPerson[] } | null;
  sections: { name: string; members: PublicPerson[] }[];
  projects: {
    name: string;
    slug: string;
    url: string | null;
    teams: { name: string; members: PublicPerson[] }[];
  }[];
}

/** Forms accept any URL scheme; a website must never link `javascript:`. */
function webUrl(value: string | null): string | null {
  return value !== null && /^https?:\/\//i.test(value) && URL.canParse(value)
    ? value
    : null;
}

function toPublicPerson(row: MemberRow, roles: string[]): PublicPerson {
  return {
    fullName: row.fullName,
    photoUrl: webUrl(row.photoUrl),
    bio: row.bio,
    githubUsername:
      row.githubUsername !== null &&
      githubUsernamePattern.test(row.githubUsername)
        ? row.githubUsername
        : null,
    linkedinUrl: webUrl(row.linkedinUrl),
    websiteUrl: webUrl(row.websiteUrl),
    facebookUrl: webUrl(row.facebookUrl),
    instagramUrl: webUrl(row.instagramUrl),
    roles,
  };
}

/** One entry per consenting person, in the order of their first role. */
function people(
  rows: readonly { member: MemberRow; roleDefinition: { name: string } }[],
): PublicPerson[] {
  const byId = new Map<string, { member: MemberRow; roles: Set<string> }>();
  for (const { member, roleDefinition } of rows) {
    if (!member.showOnWebsite || member.status === "inactive") {
      continue;
    }
    const entry = byId.get(member.id) ?? { member, roles: new Set<string>() };
    entry.roles.add(roleDefinition.name);
    byId.set(member.id, entry);
  }
  return [...byId.values()].map(({ member, roles }) =>
    toPublicPerson(member, [...roles]),
  );
}

function byName<T extends { member: { fullName: string } }>(
  rows: readonly T[],
): T[] {
  return rows.toSorted((first, second) =>
    first.member.fullName.localeCompare(second.member.fullName, "pl"),
  );
}

async function loadBoard(): Promise<PublicTeam["board"]> {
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
              member: { columns: publicMemberColumns },
              roleDefinition: { columns: { name: true, scope: true } },
            },
          },
        },
      },
    },
  });
  const term = settings?.activeBoardTerm;
  if (term === undefined || term === null) {
    return null;
  }
  return {
    term: term.name,
    members: people(
      sortBoardAssignments(
        term.roleAssignments.filter(
          (assignment) => assignment.roleDefinition.scope === "board",
        ),
      ),
    ),
  };
}

async function loadSections(): Promise<PublicTeam["sections"]> {
  const sections = await db.query.section.findMany({
    columns: { name: true },
    orderBy: asc(section.name),
    with: {
      roleAssignments: {
        columns: {},
        where: and(
          isNull(roleAssignment.endedAt),
          isNotNull(roleAssignment.sectionId),
        ),
        orderBy: asc(roleAssignment.startedAt),
        with: {
          member: { columns: publicMemberColumns },
          roleDefinition: { columns: { name: true } },
        },
      },
    },
  });
  return sections
    .map(({ name, roleAssignments }) => ({
      name,
      members: people(byName(roleAssignments)),
    }))
    .filter(({ members }) => members.length > 0);
}

async function loadProjects(): Promise<PublicTeam["projects"]> {
  const projects = await db.query.project.findMany({
    columns: { name: true, slug: true, productionUrl: true },
    where: and(eq(project.visibility, "public"), eq(project.status, "active")),
    orderBy: asc(project.name),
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
              member: { columns: publicMemberColumns },
              roleDefinition: { columns: { name: true } },
            },
          },
        },
      },
    },
  });
  return projects.map((row) => ({
    name: row.name,
    slug: row.slug,
    url: webUrl(row.productionUrl),
    teams: row.teams
      .map(({ name, members }) => ({ name, members: people(byName(members)) }))
      .filter(({ members }) => members.length > 0),
  }));
}

export async function loadPublicTeam(): Promise<PublicTeam> {
  const [board, sections, projects] = await Promise.all([
    loadBoard(),
    loadSections(),
    loadProjects(),
  ]);
  return { board, sections, projects };
}
