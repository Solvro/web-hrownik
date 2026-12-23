import type { Discrepancy } from "./types";

/** The part of the GitHub organization a discrepancy is about. */
export const DISCREPANCY_AREA_LABELS = {
  org: "Organizacja",
  teams: "Zespoły",
  repos: "Repozytoria",
} as const;

export type DiscrepancyArea = keyof typeof DISCREPANCY_AREA_LABELS;

export function parseDiscrepancyArea(value: unknown): DiscrepancyArea | null {
  return value === "org" || value === "teams" || value === "repos"
    ? value
    : null;
}

/** Null outside GitHub. */
export function discrepancyArea(
  discrepancy: Pick<Discrepancy, "target">,
): DiscrepancyArea | null {
  const kind = discrepancy.target?.kind;
  if (kind === "github_org") {
    return "org";
  }
  if (kind === "github_team") {
    return "teams";
  }
  return kind === "github_repo" ? "repos" : null;
}
