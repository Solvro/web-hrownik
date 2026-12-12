import { eq } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";

import { db } from "@/db";
import { projectRepository } from "@/db/schema/github";
import { project } from "@/db/schema/projects";
import { syncRepositories } from "@/lib/integrations/github-activity";

const client = vi.hoisted(() => ({
  rest: {
    repos: { get: vi.fn(), listCommits: vi.fn() },
    issues: { listForRepo: vi.fn() },
  },
  paginate: vi.fn(),
}));
vi.mock("@/lib/integrations/github", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/integrations/github")>()),
  getGithubOctokit: vi.fn().mockResolvedValue(client),
}));

describe("legacy activity identity recovery", () => {
  it.each([
    {
      sameId: false,
      recoveredId: "996801641",
      expectedError:
        "Powiązanie repozytorium zmieniło się podczas synchronizacji. Odśwież stronę i spróbuj ponownie.",
      expectedEvents: undefined,
      expectedCalls: 0,
    },
    {
      sameId: true,
      recoveredId: "996801640",
      expectedError: undefined,
      expectedEvents: 0,
      expectedCalls: 2,
    },
  ])(
    "verifies a concurrent recovery before attributing activity (same ID: $sameId)",
    async ({ recoveredId, expectedError, expectedEvents, expectedCalls }) => {
      const [p] = await db
        .insert(project)
        .values({ name: "Recovery", slug: `recovery-${randomUUID()}` })
        .returning();
      const [repo] = await db
        .insert(projectRepository)
        .values({
          projectId: p.id,
          githubRepoId: "0",
          githubRepoFullName: `Solvro/recovery-${randomUUID()}`,
        })
        .returning();
      client.paginate.mockReset().mockResolvedValue([]);
      client.rest.repos.get.mockImplementationOnce(async () => {
        // A webhook recovers the ID after the activity reader captured its legacy ref.
        await db
          .update(projectRepository)
          .set({ githubRepoId: recoveredId })
          .where(eq(projectRepository.id, repo.id));
        return {
          data: {
            id: 996_801_640,
            full_name: repo.githubRepoFullName,
            archived: false,
          },
        };
      });
      const [result] = await syncRepositories([repo]);
      const stored = await db.query.projectRepository.findFirst({
        where: eq(projectRepository.id, repo.id),
      });
      expect(stored?.githubRepoId).toBe(recoveredId);
      expect(result.error).toBe(expectedError);
      expect(result.eventsFetched).toBe(expectedEvents);
      expect(client.paginate).toHaveBeenCalledTimes(expectedCalls);
    },
  );
});
