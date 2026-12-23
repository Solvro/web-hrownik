import { eq } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { linkRepoToProject } from "@/actions/github";
import { db } from "@/db";
import { projectRepository } from "@/db/schema/github";
import { project } from "@/db/schema/projects";
import { listOrgRepos } from "@/lib/integrations/github";
import { syncRepositories } from "@/lib/integrations/github-activity";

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
  listOrgRepos: vi.fn(),
}));

async function rowsFor(name: string) {
  return db.query.projectRepository.findMany({
    where: eq(projectRepository.githubRepoFullName, name),
  });
}

describe("linkRepoToProject GitHub listing", () => {
  const suffix = randomUUID().slice(0, 8);
  const fullName = `org/listing-${suffix}`;
  let projectId = "";

  beforeAll(async () => {
    const [created] = await db
      .insert(project)
      .values({ name: "Projekt listing", slug: `listing-${suffix}` })
      .returning();
    projectId = created.id;
  });

  beforeEach(() => {
    vi.mocked(listOrgRepos).mockReset();
  });

  it("fails and writes nothing when GitHub can't list repositories", async () => {
    vi.mocked(listOrgRepos).mockRejectedValue(new Error("boom"));
    await expect(linkRepoToProject("777", projectId)).rejects.toThrow(
      "Nie udało się pobrać listy repozytoriów z GitHuba. Spróbuj ponownie za chwilę.",
    );
    expect(await rowsFor(fullName)).toHaveLength(0);
  });

  it("fails and writes nothing when the repository isn't listed", async () => {
    vi.mocked(listOrgRepos).mockResolvedValue([
      { id: 1, fullName: "org/other" },
    ]);
    await expect(linkRepoToProject("777", projectId)).rejects.toThrow(
      "Nie znaleziono repozytorium na GitHubie.",
    );
    expect(await rowsFor(fullName)).toHaveLength(0);
  });

  it("stores the real GitHub id when the repository is listed", async () => {
    vi.mocked(listOrgRepos).mockResolvedValue([{ id: 777, fullName }]);
    await linkRepoToProject("777", projectId);
    const rows = await rowsFor(fullName);
    expect(rows).toHaveLength(1);
    expect(rows[0].githubRepoId).toBe("777");
    expect(rows[0].githubStatus).toBe("active");
    await vi.waitFor(() => {
      expect(syncRepositories).toHaveBeenCalledExactlyOnceWith([rows[0]]);
    });
  });
  it("rejects the same GitHub ID under a renamed repository in another project", async () => {
    const oldName = `org/old-${suffix}`;
    await db.insert(projectRepository).values({
      projectId,
      githubRepoFullName: oldName,
      githubRepoId: "996801628",
    });
    vi.mocked(listOrgRepos).mockResolvedValue([
      { id: 996_801_628, fullName: `org/new-${suffix}` },
    ]);
    await expect(linkRepoToProject("996801628", projectId)).rejects.toThrow(
      "jest już przypisane do projektu",
    );
    const rows = await db.query.projectRepository.findMany({
      where: eq(projectRepository.githubRepoId, "996801628"),
    });
    expect(rows).toHaveLength(1);
    expect(rows[0].githubRepoFullName).toBe(oldName);
  });

  it("does not register a repository already owned by a legacy unknown-ID row", async () => {
    const name = `Solvro/legacy-${suffix}`;
    await db.insert(projectRepository).values({
      projectId,
      githubRepoFullName: name.toLowerCase(),
      githubRepoId: "0",
    });
    vi.mocked(listOrgRepos).mockResolvedValue([
      { id: 996_801_639, fullName: name },
    ]);
    await expect(linkRepoToProject("996801639", projectId)).rejects.toThrow(
      "jest już przypisane do projektu",
    );
    expect(
      await db.query.projectRepository.findFirst({
        where: eq(projectRepository.githubRepoId, "996801639"),
      }),
    ).toBeUndefined();
  });

  it("allows only one concurrent link of the same GitHub ID", async () => {
    const id = "996801629";
    vi.mocked(listOrgRepos).mockResolvedValue([
      { id: Number(id), fullName: `org/concurrent-${suffix}` },
    ]);
    const results = await Promise.allSettled([
      linkRepoToProject(id, projectId),
      linkRepoToProject(id, projectId),
    ]);
    expect(
      results.filter((result) => result.status === "fulfilled"),
    ).toHaveLength(1);
    expect(
      await db.query.projectRepository.findMany({
        where: eq(projectRepository.githubRepoId, id),
      }),
    ).toHaveLength(1);
  });
});
