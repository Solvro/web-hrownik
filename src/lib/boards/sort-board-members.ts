interface BoardAssignment {
  member: { fullName: string };
  roleDefinition: { name: string };
}

/**
 * Board composition order: president first, then vice-presidents, then any
 * other board roles. Within each group members are sorted by surname.
 */
export function sortBoardAssignments<T extends BoardAssignment>(
  assignments: readonly T[],
): T[] {
  return assignments.toSorted(
    (first, second) =>
      roleRank(first.roleDefinition.name) -
        roleRank(second.roleDefinition.name) ||
      compareBySurname(first.member.fullName, second.member.fullName),
  );
}

function roleRank(roleName: string): number {
  const normalized = roleName.trim().toLocaleLowerCase("pl");
  if (normalized === "prezes") {
    return 0;
  }
  if (normalized.startsWith("wiceprezes")) {
    return 1;
  }
  return 2;
}

function compareBySurname(first: string, second: string): number {
  return (
    surname(first).localeCompare(surname(second), "pl") ||
    first.localeCompare(second, "pl")
  );
}

function surname(fullName: string): string {
  return fullName.trim().split(/\s+/).at(-1) ?? "";
}
