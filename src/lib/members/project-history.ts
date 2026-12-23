export interface ProjectHistoryEntry {
  id: string;
  projectSlug: string;
  projectName: string;
  /** Team name for team roles, null for project-wide roles (e.g. Product Owner). */
  teamName: string | null;
  roleName: string;
  startedAt: Date;
  endedAt: Date | null;
}

/** Team memberships and project-scope role assignments, newest first. */
export function buildProjectHistory(
  teamMemberships: {
    id: string;
    joinedAt: Date;
    leftAt: Date | null;
    team: { name: string; project: { slug: string; name: string } };
    roleDefinition: { name: string };
  }[],
  roleAssignments: {
    id: string;
    startedAt: Date;
    endedAt: Date | null;
    roleDefinition: { scope: string; name: string };
    project: { slug: string; name: string } | null;
  }[],
): ProjectHistoryEntry[] {
  const entries: ProjectHistoryEntry[] = teamMemberships.map((row) => ({
    id: `team-${row.id}`,
    projectSlug: row.team.project.slug,
    projectName: row.team.project.name,
    teamName: row.team.name,
    roleName: row.roleDefinition.name,
    startedAt: row.joinedAt,
    endedAt: row.leftAt,
  }));
  for (const row of roleAssignments) {
    if (row.roleDefinition.scope === "project" && row.project !== null) {
      entries.push({
        id: `role-${row.id}`,
        projectSlug: row.project.slug,
        projectName: row.project.name,
        teamName: null,
        roleName: row.roleDefinition.name,
        startedAt: row.startedAt,
        endedAt: row.endedAt,
      });
    }
  }
  return entries.toSorted(
    (a, b) => b.startedAt.getTime() - a.startedAt.getTime(),
  );
}
