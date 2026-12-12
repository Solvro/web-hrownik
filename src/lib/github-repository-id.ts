/** Unknown legacy GitHub IDs must not collapse into one selectable repository. */
export function repositorySelectionId(repo: {
  id: string;
  githubRepoId: string;
}) {
  return repo.githubRepoId === "0" ? `legacy:${repo.id}` : repo.githubRepoId;
}
