import { and, eq, inArray, isNull, ne } from "drizzle-orm";

import type { DatabaseExecutor } from "@/db";
import { db } from "@/db";
import { member } from "@/db/schema/members";
import { project, team, teamMember } from "@/db/schema/projects";

/**
 * Active members who are in no current project team (completed projects
 * count as none, like in the access rules). Information only: it changes
 * neither the status, nor access, nor suggested actions.
 */
export async function listActiveMembersWithoutTeam(
  executor: DatabaseExecutor = db,
  memberIds?: readonly string[],
): Promise<string[]> {
  if (memberIds?.length === 0) {
    return [];
  }
  const [active, inTeam] = await Promise.all([
    executor
      .select({ id: member.id })
      .from(member)
      .where(
        and(
          eq(member.status, "active"),
          memberIds === undefined
            ? undefined
            : inArray(member.id, [...memberIds]),
        ),
      ),
    executor
      .selectDistinct({ memberId: teamMember.memberId })
      .from(teamMember)
      .innerJoin(team, eq(teamMember.teamId, team.id))
      .innerJoin(project, eq(team.projectId, project.id))
      .where(and(isNull(teamMember.leftAt), ne(project.status, "completed"))),
  ]);
  const withTeam = new Set(inTeam.map(({ memberId }) => memberId));
  return active.map(({ id }) => id).filter((id) => !withTeam.has(id));
}
