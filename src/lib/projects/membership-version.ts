/**
 * What a team membership looked like when its row was shown. The row's form
 * sends every field, so saving it over a membership changed since then (e.g.
 * ended through the API) would undo that change. Safe in client code.
 */
export function membershipVersion(row: {
  roleDefinitionId: string;
  joinedAt: Date;
  leftAt: Date | null;
}): string {
  return [
    row.roleDefinitionId,
    row.joinedAt.toISOString(),
    row.leftAt?.toISOString() ?? "",
  ].join("|");
}
