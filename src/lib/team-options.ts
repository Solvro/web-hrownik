/** Teams that belong to the given project (none when no project is selected). */
export function teamsForProject<T extends { projectId: string }>(
  teams: T[],
  projectId: string,
): T[] {
  if (projectId === "") {
    return [];
  }
  return teams.filter((team) => team.projectId === projectId);
}
