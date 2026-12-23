import type { Octokit } from "@octokit/rest";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { db } from "@/db";
import { githubActivityEvent, projectRepository } from "@/db/schema/github";
import { project } from "@/db/schema/projects";
import { syncProjectRepositoryActivity } from "@/lib/integrations/github-activity";

describe("syncProjectRepositoryActivity re-sync", () => {
  let projectId: string;
  let repoId: string;

  beforeEach(async () => {
    const [proj] = await db
      .insert(project)
      .values({ name: "Resync test", slug: "resync-test" })
      .returning();
    projectId = proj.id;
    const [repo] = await db
      .insert(projectRepository)
      .values({
        projectId,
        githubRepoFullName: "solvro/resync-test",
        githubRepoId: "resync-test",
      })
      .returning();
    repoId = repo.id;
    await db.insert(githubActivityEvent).values({
      projectRepositoryId: repoId,
      projectId,
      githubLogin: "Konrad",
      type: "commit",
      externalId: "abc",
      occurredAt: new Date(),
      url: "https://x",
    });
  });

  afterEach(async () => {
    await db.delete(project).where(eq(project.id, projectId));
  });

  it("repairs legacy rows that stored an author name as the login", async () => {
    const commit = {
      sha: "abc",
      author: null,
      commit: {
        author: {
          name: "Konrad",
          email: "k@example.com",
          date: new Date().toISOString(),
        },
        message: "x",
      },
      html_url: "https://x",
    };
    // First call lists commits (duplicated to cover batch dedupe), second
    // lists issues and PRs.
    const paginate = vi
      .fn()
      .mockResolvedValueOnce([commit, commit])
      .mockResolvedValueOnce([]);
    const octokit = {
      rest: { repos: { listCommits: {} }, issues: { listForRepo: {} } },
      paginate,
    } as unknown as Octokit;

    const inserted = await syncProjectRepositoryActivity(
      { id: repoId, projectId, githubRepoFullName: "solvro/resync-test" },
      octokit,
      new Map(),
    );

    expect(inserted).toBe(0);
    const row = await db.query.githubActivityEvent.findFirst({
      where: eq(githubActivityEvent.projectRepositoryId, repoId),
    });
    expect(row?.githubLogin).toBeNull();
    expect(row?.authorName).toBe("Konrad");
    expect(row?.authorEmail).toBe("k@example.com");
  });
});
