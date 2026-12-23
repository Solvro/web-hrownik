import { and, asc, count, desc, eq, or } from "drizzle-orm";
import * as z from "zod";

import { db } from "@/db";
import { projectStatusEnum } from "@/db/schema/enums";
import { projectRepository } from "@/db/schema/github";
import { project, projectStatus, team, teamMember } from "@/db/schema/projects";
import { roleAssignment } from "@/db/schema/roles";
import { idInput } from "@/lib/api/commands/input";
import { toFormDate, toOptionalFormDate } from "@/lib/form-dates";
import { OperationError } from "@/lib/operation-error";
import { projectEndDate } from "@/lib/project-dates";

import type { Reader } from "./shared";
import { matchesWords, pageInput, searchInputSchema } from "./shared";

export const listProjectsInputSchema = z.strictObject({
  query: searchInputSchema,
  status: z
    .enum(projectStatusEnum.enumValues)
    .optional()
    .meta({ description: "Tylko projekty o tym statusie." }),
  ...pageInput,
});

export const getProjectInputSchema = z.strictObject({
  projectId: idInput("ID projektu albo jego slug z adresu strony."),
});

export async function listProjects(
  _reader: Reader,
  input: z.infer<typeof listProjectsInputSchema>,
) {
  const where = and(
    matchesWords(input.query, [project.name, project.slug]),
    input.status === undefined ? undefined : eq(project.status, input.status),
  );
  const [projects, [{ total }]] = await Promise.all([
    db.query.project.findMany({
      columns: {
        id: true,
        name: true,
        slug: true,
        status: true,
        visibility: true,
      },
      where,
      orderBy: [asc(project.name), asc(project.id)],
      limit: input.limit,
      offset: input.offset,
    }),
    db.select({ total: count() }).from(project).where(where),
  ]);
  return { total, limit: input.limit, offset: input.offset, projects };
}

export async function getProject(
  _reader: Reader,
  { projectId }: z.infer<typeof getProjectInputSchema>,
) {
  const row = await db.query.project.findFirst({
    columns: {
      id: true,
      name: true,
      slug: true,
      status: true,
      visibility: true,
      productionUrl: true,
      driveFolderUrl: true,
      projectCardDriveUrl: true,
      reportDriveUrl: true,
      githubProjectUrl: true,
      startedAt: true,
      endedAt: true,
      leaderboardLimit: true,
      leaderboardIncludeExternal: true,
      leaderboardIncludeBots: true,
    },
    where: or(eq(project.id, projectId), eq(project.slug, projectId)),
    with: {
      roleAssignments: {
        columns: { id: true, startedAt: true, endedAt: true },
        orderBy: desc(roleAssignment.startedAt),
        with: {
          member: { columns: { id: true, fullName: true } },
          roleDefinition: { columns: { id: true, name: true } },
        },
      },
      teams: {
        columns: { id: true, name: true },
        orderBy: asc(team.name),
        with: {
          members: {
            columns: { id: true, joinedAt: true, leftAt: true },
            orderBy: asc(teamMember.joinedAt),
            with: {
              member: { columns: { id: true, fullName: true } },
              roleDefinition: { columns: { id: true, name: true } },
            },
          },
        },
      },
      repositories: {
        columns: { id: true, githubRepoFullName: true, githubStatus: true },
        orderBy: asc(projectRepository.githubRepoFullName),
      },
      statusHistory: {
        columns: { status: true, createdAt: true },
        orderBy: desc(projectStatus.createdAt),
      },
    },
  });
  if (row === undefined) {
    throw new OperationError("not_found", "Nie znaleziono projektu.");
  }
  return {
    ...row,
    startedAt: toOptionalFormDate(row.startedAt),
    endedAt: toOptionalFormDate(projectEndDate(row)),
    roleAssignments: row.roleAssignments.map((assignment) => ({
      roleAssignmentId: assignment.id,
      member: assignment.member,
      role: assignment.roleDefinition,
      startedAt: toFormDate(assignment.startedAt),
      endedAt: toOptionalFormDate(assignment.endedAt),
    })),
    teams: row.teams.map((teamRow) => ({
      id: teamRow.id,
      name: teamRow.name,
      members: teamRow.members.map((membership) => ({
        teamMembershipId: membership.id,
        member: membership.member,
        role: membership.roleDefinition,
        joinedAt: toFormDate(membership.joinedAt),
        leftAt: toOptionalFormDate(membership.leftAt),
      })),
    })),
    statusHistory: row.statusHistory.map(({ status, createdAt }) => ({
      status,
      since: toFormDate(createdAt),
    })),
  };
}
