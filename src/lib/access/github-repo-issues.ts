import type { RepoAccess } from "./github-repo-view";

export function hasRepoIssue(access: RepoAccess | undefined): boolean {
  return (
    access !== undefined &&
    (access.direct.length > 0 || access.teams.some((team) => team.mismatch))
  );
}
