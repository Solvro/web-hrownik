import { and, eq, inArray, isNull, ne, or, sql } from "drizzle-orm";

import type { DatabaseExecutor } from "@/db";
import { boardSettings } from "@/db/schema/boards";
import { member } from "@/db/schema/members";
import { project, team, teamMember } from "@/db/schema/projects";
import {
  permissionGrant,
  roleAssignment,
  roleDefinition,
  roleDefinitionPermissionGroup,
} from "@/db/schema/roles";
import { section } from "@/db/schema/sections";

import type { MemberFacts, NamedRef } from "./types";

function addUnique<T extends NamedRef>(list: T[], item: T) {
  if (!list.some(({ id }) => id === item.id)) {
    list.push(item);
  }
}

/**
 * Loads what access rules match on, for the given members (or everyone).
 * Takes the caller's transaction so a preview can read the state both
 * before and after an uncommitted mutation. Completed projects grant
 * nothing; suspended ones still do.
 */
export async function loadMemberFacts(
  executor: DatabaseExecutor,
  memberIds: readonly string[] | "all",
): Promise<MemberFacts[]> {
  if (memberIds !== "all" && memberIds.length === 0) {
    return [];
  }
  const ids = memberIds === "all" ? null : [...memberIds];

  const [leadRoles, members, assignments, teamMemberships] = await Promise.all([
    // The same grant that makes someone a project leader in permissions.ts.
    executor
      .selectDistinct({
        roleId: roleDefinitionPermissionGroup.roleDefinitionId,
      })
      .from(roleDefinitionPermissionGroup)
      .innerJoin(
        permissionGrant,
        eq(
          permissionGrant.permissionGroupId,
          roleDefinitionPermissionGroup.permissionGroupId,
        ),
      )
      .where(
        and(
          eq(permissionGrant.resource, "project_team"),
          eq(permissionGrant.action, "lead"),
        ),
      ),
    executor
      .select({
        id: member.id,
        fullName: member.fullName,
        status: member.status,
      })
      .from(member)
      .where(ids === null ? undefined : inArray(member.id, ids)),
    executor
      .select({
        memberId: roleAssignment.memberId,
        roleId: roleDefinition.id,
        roleName: roleDefinition.name,
        scope: roleDefinition.scope,
        sectionId: section.id,
        sectionName: section.name,
        projectId: project.id,
        projectName: project.name,
        projectStatus: project.status,
      })
      .from(roleAssignment)
      .innerJoin(
        roleDefinition,
        eq(roleAssignment.roleDefinitionId, roleDefinition.id),
      )
      .leftJoin(section, eq(roleAssignment.sectionId, section.id))
      .leftJoin(project, eq(roleAssignment.projectId, project.id))
      .where(
        and(
          ids === null ? undefined : inArray(roleAssignment.memberId, ids),
          isNull(roleAssignment.endedAt),
          // Same rule as getMemberPermissions: board roles count only
          // within the active term.
          or(
            ne(roleDefinition.scope, "board"),
            sql`${roleAssignment.boardTermId} = (SELECT ${boardSettings.activeBoardTermId} FROM ${boardSettings} WHERE ${boardSettings.id} = 'singleton')`,
          ),
        ),
      ),
    executor
      .select({
        memberId: teamMember.memberId,
        teamId: team.id,
        teamName: team.name,
        projectId: project.id,
        projectName: project.name,
        roleId: roleDefinition.id,
        roleName: roleDefinition.name,
      })
      .from(teamMember)
      .innerJoin(team, eq(teamMember.teamId, team.id))
      .innerJoin(project, eq(team.projectId, project.id))
      .innerJoin(
        roleDefinition,
        eq(teamMember.roleDefinitionId, roleDefinition.id),
      )
      .where(
        and(
          ids === null ? undefined : inArray(teamMember.memberId, ids),
          isNull(teamMember.leftAt),
          ne(project.status, "completed"),
        ),
      ),
  ]);

  const leadRoleIds = new Set(leadRoles.map(({ roleId }) => roleId));
  const factsById = new Map<string, MemberFacts>(
    members.map((row) => [
      row.id,
      {
        memberId: row.id,
        fullName: row.fullName,
        status: row.status,
        sections: [],
        roles: [],
        teams: [],
        projects: [],
        leads: [],
      },
    ]),
  );

  for (const row of assignments) {
    const facts = factsById.get(row.memberId);
    if (facts === undefined) {
      continue;
    }
    if (row.projectId !== null && row.projectName !== null) {
      if (row.projectStatus === "completed") {
        continue;
      }
      addUnique(facts.projects, { id: row.projectId, name: row.projectName });
      if (row.scope === "project" && leadRoleIds.has(row.roleId)) {
        facts.leads.push({
          id: row.projectId,
          name: row.projectName,
          via: row.roleName,
        });
      }
    }
    if (row.sectionId !== null && row.sectionName !== null) {
      addUnique(facts.sections, { id: row.sectionId, name: row.sectionName });
    }
    addUnique(facts.roles, { id: row.roleId, name: row.roleName });
  }

  for (const row of teamMemberships) {
    const facts = factsById.get(row.memberId);
    if (facts === undefined) {
      continue;
    }
    addUnique(facts.teams, {
      id: row.teamId,
      name: row.teamName,
      projectId: row.projectId,
      projectName: row.projectName,
    });
    addUnique(facts.projects, { id: row.projectId, name: row.projectName });
    // A team role (e.g. Tech Lead) held in an active team counts as holding
    // that role, so rules can target project leads across projects.
    addUnique(facts.roles, { id: row.roleId, name: row.roleName });
    if (leadRoleIds.has(row.roleId)) {
      facts.leads.push({
        id: row.projectId,
        name: row.projectName,
        via: `${row.roleName} w zespole ${row.teamName}`,
      });
    }
  }

  return [...factsById.values()];
}
