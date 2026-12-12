/** Unknown legacy GitHub IDs must not collapse into one selectable repository. */
export function repositorySelectionId(repo: {
  id: string;
  githubRepoId: string;
}) {
  return repo.githubRepoId === "0" ? `legacy:${repo.id}` : repo.githubRepoId;
}

/** Known IDs survive renames; only unresolved legacy rows fall back to names. */
export function isRepositoryRegistered(
  repo: { id: number; fullName: string },
  registrations: readonly {
    githubRepoId: string;
    githubRepoFullName: string;
  }[],
) {
  return registrations.some((registration) =>
    registration.githubRepoId === "0"
      ? registration.githubRepoFullName.toLowerCase() ===
        repo.fullName.toLowerCase()
      : registration.githubRepoId === String(repo.id),
  );
}
