import type { DatabaseExecutor } from "@/db";
import { db } from "@/db";
import { projectRepository } from "@/db/schema/github";

import { targetKey } from "./catalog";

/**
 * Names of the project repositories by target key. A repository has no
 * catalogue row until a scan can read it, and nobody should see its number.
 */
export async function loadRepoLabels(
  executor: DatabaseExecutor = db,
): Promise<Record<string, string>> {
  const rows = await executor
    .select({
      id: projectRepository.githubRepoId,
      fullName: projectRepository.githubRepoFullName,
    })
    .from(projectRepository);
  return Object.fromEntries(
    rows.map(({ id, fullName }) => [
      targetKey({ provider: "github", kind: "github_repo", id }),
      fullName,
    ]),
  );
}
