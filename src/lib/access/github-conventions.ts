/**
 * GitHub team naming for projects. A project gets a parent team `<slug>`
 * (mentions and grouping, no repository permissions), one sub-team
 * `<slug>-<team>` per HRownik team and `<slug>-leads` for the leaders.
 * Repository permissions are set per team assignment (`team_repository`),
 * never by naming convention; `admin` is never granted.
 */

export type ProjectTeamKind = "project" | "team" | "leads";

export interface ProjectTeamPlan {
  kind: ProjectTeamKind;
  /** GitHub team name; its slug is the same string. */
  name: string;
  /** Name of the parent team in this plan, null for the project team. */
  parentName: string | null;
  /** The HRownik team a sub-team mirrors. */
  teamId: string | null;
}

export const RESERVED_TEAM_NAME_MESSAGE =
  "Nazwa „leads” jest zajęta przez zespół liderów, więc ten zespół nie dostanie własnego zespołu na GitHubie. Zmień jego nazwę.";

/** GitHub's name → slug rule, close enough to find a team that already exists. */
export function toTeamSlug(name: string): string {
  return name
    .replaceAll("ł", "l")
    .replaceAll("Ł", "L")
    .normalize("NFKD")
    .replaceAll(/\p{M}/gu, "")
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, "-")
    .replaceAll(/^-+|-+$/g, "");
}

export function isReservedTeamName(name: string): boolean {
  return toTeamSlug(name) === "leads";
}

export function planProjectTeams(
  project: { slug: string },
  teams: readonly { id: string; name: string }[],
): ProjectTeamPlan[] {
  const parent = toTeamSlug(project.slug);
  return [
    {
      kind: "project",
      name: parent,
      parentName: null,
      teamId: null,
    },
    // A team called „leads" would take over `<slug>-leads`.
    ...teams
      .filter((team) => !isReservedTeamName(team.name))
      .map((team): ProjectTeamPlan => ({
        kind: "team",
        name: `${parent}-${toTeamSlug(team.name)}`,
        parentName: parent,
        teamId: team.id,
      })),
    {
      kind: "leads",
      name: `${parent}-leads`,
      parentName: parent,
      teamId: null,
    },
  ];
}

/** The part of a plan that doesn't exist on GitHub yet, parents first. */
export function missingProjectTeams(
  plan: readonly ProjectTeamPlan[],
  existingSlugs: Iterable<string>,
): ProjectTeamPlan[] {
  const existing = new Set(existingSlugs);
  return plan.filter(({ name }) => !existing.has(toTeamSlug(name)));
}
