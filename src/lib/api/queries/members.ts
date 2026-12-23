import type { SQL } from "drizzle-orm";
import {
  and,
  asc,
  count,
  desc,
  eq,
  exists,
  inArray,
  isNull,
  or,
} from "drizzle-orm";
import * as z from "zod";

import { db } from "@/db";
import { member, memberEmail } from "@/db/schema/members";
import {
  project as projectTable,
  team,
  teamMember,
} from "@/db/schema/projects";
import { roleAssignment } from "@/db/schema/roles";
import { section as sectionTable } from "@/db/schema/sections";
import { idInput } from "@/lib/api/commands/input";
import { loadPrivateMemberData } from "@/lib/api/private-data";
import { toFormDate, toOptionalFormDate } from "@/lib/form-dates";
import { OperationError } from "@/lib/operation-error";
import { memberStatusOptions } from "@/lib/schemas/members";

import { boardTermStates } from "./boards";
import type { Reader } from "./shared";
import {
  canReadPrivateMemberData,
  matchesWords,
  pageInput,
  searchInputSchema,
} from "./shared";

export const searchMembersInputSchema = z.strictObject({
  query: searchInputSchema,
  status: z
    .enum(memberStatusOptions)
    .optional()
    .meta({ description: "Tylko osoby o tym statusie." }),
  sectionId: idInput("Tylko osoby z aktywną rolą w tej sekcji.").optional(),
  projectId: idInput(
    "ID albo slug projektu: tylko osoby z aktywną rolą w nim lub w jego zespole.",
  ).optional(),
  ...pageInput,
});

export const getMemberInputSchema = z.strictObject({
  memberId: idInput("ID członka."),
});

function activeAssignmentOf(target: SQL): SQL {
  return exists(
    db
      .select({ id: roleAssignment.id })
      .from(roleAssignment)
      .where(
        and(
          eq(roleAssignment.memberId, member.id),
          isNull(roleAssignment.endedAt),
          target,
        ),
      ),
  );
}

function inProject(projectId: string): SQL | undefined {
  return or(
    activeAssignmentOf(eq(roleAssignment.projectId, projectId)),
    exists(
      db
        .select({ id: teamMember.id })
        .from(teamMember)
        .innerJoin(team, eq(team.id, teamMember.teamId))
        .where(
          and(
            eq(teamMember.memberId, member.id),
            isNull(teamMember.leftAt),
            eq(team.projectId, projectId),
          ),
        ),
    ),
  );
}

/** Distinct by ID, in order of appearance. */
function distinct<T extends { id: string }>(rows: readonly (T | null)[]): T[] {
  const byId = new Map<string, T>();
  for (const row of rows) {
    if (row !== null && !byId.has(row.id)) {
      byId.set(row.id, row);
    }
  }
  return [...byId.values()];
}

/** An unknown ID must not look like an empty result. */
async function resolveFilters(input: z.infer<typeof searchMembersInputSchema>) {
  let projectId = input.projectId;
  if (projectId !== undefined) {
    const found = await db.query.project.findFirst({
      columns: { id: true },
      where: or(
        eq(projectTable.id, projectId),
        eq(projectTable.slug, projectId),
      ),
    });
    if (found === undefined) {
      throw new OperationError("not_found", "Nie znaleziono projektu.");
    }
    projectId = found.id;
  }
  if (input.sectionId !== undefined) {
    const found = await db.query.section.findFirst({
      columns: { id: true },
      where: eq(sectionTable.id, input.sectionId),
    });
    if (found === undefined) {
      throw new OperationError("not_found", "Nie znaleziono sekcji.");
    }
  }
  return { ...input, projectId };
}

export async function searchMembers(
  reader: Reader,
  query: z.infer<typeof searchMembersInputSchema>,
) {
  const input = await resolveFilters(query);
  const matchingText = matchesWords(input.query, [
    member.fullName,
    member.githubUsername,
  ]);
  // Only for readers who may see the addresses: a match would reveal them.
  const matchingEmail =
    input.query !== undefined &&
    input.query !== "" &&
    canReadPrivateMemberData(reader)
      ? inArray(
          member.id,
          db
            .select({ id: memberEmail.memberId })
            .from(memberEmail)
            .where(matchesWords(input.query, [memberEmail.email])),
        )
      : undefined;
  const where = and(
    matchingText === undefined ? undefined : or(matchingText, matchingEmail),
    input.status === undefined ? undefined : eq(member.status, input.status),
    input.sectionId === undefined
      ? undefined
      : activeAssignmentOf(eq(roleAssignment.sectionId, input.sectionId)),
    input.projectId === undefined ? undefined : inProject(input.projectId),
  );

  const [page, [{ total }]] = await Promise.all([
    db
      .select({ id: member.id })
      .from(member)
      .where(where)
      .orderBy(asc(member.fullName), asc(member.id))
      .limit(input.limit)
      .offset(input.offset),
    db.select({ total: count() }).from(member).where(where),
  ]);
  const rows =
    page.length === 0
      ? []
      : await db.query.member.findMany({
          columns: {
            id: true,
            fullName: true,
            status: true,
            githubUsername: true,
          },
          where: inArray(
            member.id,
            page.map(({ id }) => id),
          ),
          orderBy: [asc(member.fullName), asc(member.id)],
          with: {
            roleAssignments: {
              columns: { id: true },
              where: isNull(roleAssignment.endedAt),
              orderBy: asc(roleAssignment.startedAt),
              with: {
                section: { columns: { id: true, name: true } },
                project: { columns: { id: true, name: true } },
              },
            },
            teamMemberships: {
              columns: { id: true },
              where: isNull(teamMember.leftAt),
              orderBy: asc(teamMember.joinedAt),
              with: {
                team: {
                  columns: { id: true },
                  with: { project: { columns: { id: true, name: true } } },
                },
              },
            },
          },
        });

  return {
    total,
    limit: input.limit,
    offset: input.offset,
    members: rows.map(({ roleAssignments, teamMemberships, ...row }) => ({
      ...row,
      sections: distinct(roleAssignments.map(({ section }) => section)),
      projects: distinct([
        ...roleAssignments.map(({ project }) => project),
        ...teamMemberships.map((membership) => membership.team.project),
      ]),
    })),
  };
}

export async function getMember(
  reader: Reader,
  { memberId }: z.infer<typeof getMemberInputSchema>,
) {
  const isPrivate = canReadPrivateMemberData(reader);
  const profile = await db.query.member.findFirst({
    columns: {
      id: true,
      fullName: true,
      status: true,
      githubUsername: true,
      facebookUrl: true,
      linkedinUrl: true,
      instagramUrl: true,
      websiteUrl: true,
      photoUrl: true,
      studyDepartment: true,
      studyField: true,
      studyYear: true,
      bio: true,
      showOnWebsite: true,
    },
    where: eq(member.id, memberId),
    with: {
      parent: { columns: { id: true, fullName: true } },
      roleAssignments: {
        columns: { id: true, startedAt: true, endedAt: true },
        orderBy: desc(roleAssignment.startedAt),
        with: {
          roleDefinition: { columns: { id: true, name: true, scope: true } },
          boardTerm: { columns: { id: true, name: true } },
          section: { columns: { id: true, name: true } },
          project: { columns: { id: true, name: true, slug: true } },
        },
      },
      teamMemberships: {
        columns: { id: true, joinedAt: true, leftAt: true },
        orderBy: desc(teamMember.joinedAt),
        with: {
          roleDefinition: { columns: { id: true, name: true } },
          team: {
            columns: { id: true, name: true },
            with: {
              project: { columns: { id: true, name: true, slug: true } },
            },
          },
        },
      },
    },
  });
  if (profile === undefined) {
    throw new OperationError("not_found", "Nie znaleziono członka.");
  }

  const { roleAssignments, teamMemberships, ...fields } = profile;
  const termStates = await boardTermStates();
  return {
    ...fields,
    ...(isPrivate ? await loadPrivateMemberData(memberId) : {}),
    roleAssignments: roleAssignments.map((assignment) => ({
      roleAssignmentId: assignment.id,
      role: assignment.roleDefinition,
      boardTerm:
        assignment.boardTerm === null
          ? null
          : {
              ...assignment.boardTerm,
              state: termStates.get(assignment.boardTerm.id) ?? "past",
            },
      section: assignment.section,
      project: assignment.project,
      startedAt: toFormDate(assignment.startedAt),
      endedAt: toOptionalFormDate(assignment.endedAt),
    })),
    teamMemberships: teamMemberships.map((membership) => ({
      teamMembershipId: membership.id,
      team: { id: membership.team.id, name: membership.team.name },
      project: membership.team.project,
      role: membership.roleDefinition,
      joinedAt: toFormDate(membership.joinedAt),
      leftAt: toOptionalFormDate(membership.leftAt),
    })),
  };
}
