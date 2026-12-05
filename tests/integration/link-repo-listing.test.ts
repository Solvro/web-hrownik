import { eq } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { linkRepoToProject } from "@/actions/github";
import { db } from "@/db";
import { projectRepository } from "@/db/schema/github";
import { project } from "@/db/schema/projects";
import { listOrgRepos } from "@/lib/integrations/github";

import { getAdminMemberId } from "./helpers";

vi.mock("@/lib/current-member", () => ({
  getCurrentMember: async () => ({ id: await getAdminMemberId() }),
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
    await expect(linkRepoToProject(fullName, projectId)).rejects.toThrow(
      "Nie udało się pobrać listy repozytoriów z GitHuba. Spróbuj ponownie za chwilę.",
    );
    expect(await rowsFor(fullName)).toHaveLength(0);
  });

  it("fails and writes nothing when the repository isn't listed", async () => {
    vi.mocked(listOrgRepos).mockResolvedValue([
      { id: 1, fullName: "org/other" },
    ]);
    await expect(linkRepoToProject(fullName, projectId)).rejects.toThrow(
      "Nie znaleziono repozytorium na GitHubie.",
    );
    expect(await rowsFor(fullName)).toHaveLength(0);
  });

  it("stores the real GitHub id when the repository is listed", async () => {
    vi.mocked(listOrgRepos).mockResolvedValue([{ id: 777, fullName }]);
    await linkRepoToProject(fullName, projectId);
    const rows = await rowsFor(fullName);
    expect(rows).toHaveLength(1);
    expect(rows[0].githubRepoId).toBe("777");
    expect(rows[0].githubStatus).toBe("active");
  });
});
