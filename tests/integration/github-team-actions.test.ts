import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";

import {
  createConventionTeam,
  createMissingProjectTeams,
} from "@/actions/github";
import { assignRepoToTeam } from "@/actions/projects";
import { db } from "@/db";
import { projectRepository } from "@/db/schema/github";
import { project, team } from "@/db/schema/projects";

import { createTestMember } from "./access-helpers";
import { getAdminMemberId } from "./helpers";

const current = vi.hoisted(() => ({ memberId: "" }));

vi.mock("@/lib/current-member", () => ({
  getCurrentMember: async () => ({
    id: current.memberId === "" ? await getAdminMemberId() : current.memberId,
  }),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

async function setup() {
  const suffix = randomUUID().slice(0, 8);
  const [a, b] = await db
    .insert(project)
    .values([
      { name: "A", slug: `act-a-${suffix}` },
      { name: "B", slug: `act-b-${suffix}` },
    ])
    .returning();
  const [teamB] = await db
    .insert(team)
    .values({ projectId: b.id, name: "Zespół B" })
    .returning();
  const [repoA] = await db
    .insert(projectRepository)
    .values({
      projectId: a.id,
      githubRepoFullName: `org/${suffix}`,
      githubRepoId: String(Math.floor(Math.random() * 1e9)),
    })
    .returning();
  return { a, b, teamB, repoA };
}

describe("github team actions", () => {
  it("rejects assigning a repository to a team of another project", async () => {
    current.memberId = "";
    const { repoA, teamB } = await setup();
    await expect(assignRepoToTeam(repoA.id, teamB.id, "push")).rejects.toThrow(
      "Zespół i repozytorium muszą należeć do tego samego projektu.",
    );
  });

  it("lets only the board create GitHub teams", async () => {
    const { b, teamB } = await setup();
    current.memberId = await createTestMember("Zwykły", "active");
    await expect(createConventionTeam(teamB.id)).rejects.toThrow();
    await expect(createMissingProjectTeams(b.id)).rejects.toThrow();
    current.memberId = "";
  });
});
