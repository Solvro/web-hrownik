import { eq, inArray } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";

import { createProject, updateProject } from "@/actions/projects";
import { db } from "@/db";
import {
  githubActivityEvent,
  projectRepository,
  teamRepository,
} from "@/db/schema/github";
import { project, team } from "@/db/schema/projects";
import { listOrgRepos } from "@/lib/integrations/github";
import * as githubRepositories from "@/lib/integrations/github-repositories";
import type { ProjectFormValues } from "@/lib/schemas/projects";

import { getAdminMemberId } from "./helpers";

vi.mock("@/lib/current-member", () => ({
  getCurrentMember: async () => ({ id: await getAdminMemberId() }),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(url);
  },
}));
vi.mock("@/lib/integrations/github", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/integrations/github")>()),
  isGithubConfigured: () => true,
  listOrgRepos: vi.fn(),
}));

function values(slug: string, repositoryIds: string[]): ProjectFormValues {
  return {
    name: "Projekt repozytorium",
    slug,
    status: "active",
    visibility: "internal",
    leaderboardLimit: 5,
    leaderboardIncludeExternal: true,
    leaderboardIncludeBots: false,
    repositoryIds,
    projectRoles: [],
  };
}

describe("project repository identity", () => {
  it("preserves the registration, team links and activity when the repository name changes", async () => {
    const suffix = randomUUID();
    const slug = `identity-${suffix}`;
    const [p] = await db
      .insert(project)
      .values({ name: "Projekt", slug })
      .returning();
    const [repo] = await db
      .insert(projectRepository)
      .values({
        projectId: p.id,
        githubRepoId: "996801630",
        githubRepoFullName: "Solvro/old-name",
      })
      .returning();
    const [t] = await db
      .insert(team)
      .values({ projectId: p.id, name: "Zespół" })
      .returning();
    const [link] = await db
      .insert(teamRepository)
      .values({ teamId: t.id, projectRepositoryId: repo.id })
      .returning();
    const [event] = await db
      .insert(githubActivityEvent)
      .values({
        projectId: p.id,
        projectRepositoryId: repo.id,
        type: "commit",
        externalId: "sha",
        occurredAt: new Date(),
        url: "https://github.com/Solvro/old-name/commit/sha",
      })
      .returning();
    vi.mocked(listOrgRepos).mockResolvedValue([
      { id: 996_801_630, fullName: "Solvro/new-name" },
    ]);

    await expect(
      updateProject(p.id, values(slug, [repo.githubRepoId])),
    ).rejects.toThrow(`/projects/${slug}`);
    expect(
      await db.query.projectRepository.findFirst({
        where: eq(projectRepository.id, repo.id),
      }),
    ).toBeDefined();
    expect(
      await db.query.teamRepository.findFirst({
        where: eq(teamRepository.id, link.id),
      }),
    ).toBeDefined();
    expect(
      await db.query.githubActivityEvent.findFirst({
        where: eq(githubActivityEvent.id, event.id),
      }),
    ).toBeDefined();

    // Existing selections can also be retained during a GitHub outage.
    vi.mocked(listOrgRepos).mockRejectedValue(new Error("GitHub unavailable"));
    await expect(
      updateProject(p.id, values(slug, [repo.githubRepoId])),
    ).rejects.toThrow(`/projects/${slug}`);
    expect(
      await db.query.teamRepository.findFirst({
        where: eq(teamRepository.id, link.id),
      }),
    ).toBeDefined();
  });

  it("rejects linking a renamed repository to another project before creating the project", async () => {
    const slug = `duplicate-${randomUUID()}`;
    const [p] = await db
      .insert(project)
      .values({ name: "Właściciel", slug: `owner-${randomUUID()}` })
      .returning();
    await db.insert(projectRepository).values({
      projectId: p.id,
      githubRepoId: "996801631",
      githubRepoFullName: "Solvro/ww25",
    });
    vi.mocked(listOrgRepos).mockResolvedValue([
      { id: 996_801_631, fullName: "Solvro/ww26" },
    ]);
    await expect(createProject(values(slug, ["996801631"]))).rejects.toThrow(
      "jest już przypisane do projektu",
    );
    expect(
      await db.query.project.findFirst({ where: eq(project.slug, slug) }),
    ).toBeUndefined();
  });

  it("rolls back the losing project when concurrent creates claim one repository", async () => {
    const slugs = [`race-a-${randomUUID()}`, `race-b-${randomUUID()}`];
    vi.mocked(listOrgRepos).mockResolvedValue([
      { id: 996_801_632, fullName: "Solvro/race" },
    ]);
    const preflight = githubRepositories.assertRepositoriesUnlinked;
    const ready = Promise.withResolvers<boolean>();
    let checked = 0;
    const spy = vi
      .spyOn(githubRepositories, "assertRepositoriesUnlinked")
      .mockImplementation(async (repos) => {
        await preflight(repos);
        checked += 1;
        if (checked === 2) {
          ready.resolve(true);
        }
        await ready.promise;
      });
    try {
      const results = await Promise.allSettled(
        slugs.map(async (slug) => createProject(values(slug, ["996801632"]))),
      );
      expect(checked).toBe(2);
      const reasons = results.flatMap((result) =>
        result.status === "rejected" ? [result.reason as unknown] : [],
      );
      expect(
        reasons.some(
          (reason) =>
            (reason as { cause?: { code?: string } }).cause?.code === "23505",
        ),
      ).toBe(true);
    } finally {
      spy.mockRestore();
    }
    expect(
      await db.query.project.findMany({ where: inArray(project.slug, slugs) }),
    ).toHaveLength(1);
    expect(
      await db.query.projectRepository.findMany({
        where: eq(projectRepository.githubRepoId, "996801632"),
      }),
    ).toHaveLength(1);
  });

  it("deduplicates repeated selections of a GitHub repository ID", async () => {
    const slug = `repeated-${randomUUID()}`;
    vi.mocked(listOrgRepos).mockResolvedValue([
      { id: 996_801_633, fullName: "Solvro/repeated" },
    ]);
    await expect(
      createProject(values(slug, ["996801633", "996801633"])),
    ).rejects.toThrow(`/projects/${slug}`);
    expect(
      await db.query.projectRepository.findMany({
        where: eq(projectRepository.githubRepoId, "996801633"),
      }),
    ).toHaveLength(1);
  });
});
