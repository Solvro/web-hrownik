import { eq } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it, vi } from "vitest";

import { linkRepoToProjectAndTeam } from "@/actions/github";
import { db } from "@/db";
import { projectRepository, teamRepository } from "@/db/schema/github";
import { project, team } from "@/db/schema/projects";

import { getAdminMemberId } from "./helpers";

vi.mock("@/lib/current-member", () => ({
  getCurrentMember: async () => ({ id: await getAdminMemberId() }),
}));

// `after` needs a request scope; run the backfill at once.
vi.mock("next/server", () => ({
  after: (task: () => Promise<void>) => void task(),
}));

vi.mock("@/lib/integrations/github-activity", () => ({
  syncRepositories: vi.fn(),
}));

vi.mock("next/cache", () => ({
  revalidatePath: vi.fn(),
}));

vi.mock("@/lib/integrations/github", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/integrations/github")>()),
  isGithubConfigured: () => true,
  listOrgRepos: vi
    .fn()
    .mockResolvedValue([{ id: 123, fullName: "org/repo-y" }]),
}));

describe("linkRepoToProjectAndTeam", () => {
  let projectAId = "";
  let projectBId = "";
  let teamBId = "";

  beforeAll(async () => {
    const suffix = randomUUID().slice(0, 8);
    const [a] = await db
      .insert(project)
      .values({ name: "Projekt A", slug: `link-repo-a-${suffix}` })
      .returning();
    const [b] = await db
      .insert(project)
      .values({ name: "Projekt B", slug: `link-repo-b-${suffix}` })
      .returning();
    const [t] = await db
      .insert(team)
      .values({ projectId: b.id, name: "Zespół B" })
      .returning();
    projectAId = a.id;
    projectBId = b.id;
    teamBId = t.id;
  });

  it("rejects a team that belongs to another project", async () => {
    await expect(
      linkRepoToProjectAndTeam("123", projectAId, teamBId),
    ).rejects.toThrow("Wybrany zespół nie należy do tego projektu.");

    const rows = await db.query.projectRepository.findMany({
      where: eq(projectRepository.githubRepoFullName, "org/repo-x"),
    });
    expect(rows).toHaveLength(0);
  });

  it("rejects an unknown team", async () => {
    await expect(
      linkRepoToProjectAndTeam("123", projectAId, randomUUID()),
    ).rejects.toThrow("Nie znaleziono zespołu.");
  });

  it("links the repository to the project and its team", async () => {
    await linkRepoToProjectAndTeam("123", projectBId, teamBId);

    const linked = await db.query.projectRepository.findFirst({
      where: eq(projectRepository.githubRepoFullName, "org/repo-y"),
    });
    expect(linked?.projectId).toBe(projectBId);
    const teamLinks = await db.query.teamRepository.findMany({
      where: eq(teamRepository.projectRepositoryId, linked?.id ?? ""),
    });
    expect(teamLinks.map((l) => l.teamId)).toEqual([teamBId]);
  });
});
