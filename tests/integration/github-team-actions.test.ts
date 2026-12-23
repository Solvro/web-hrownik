import { and, eq } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  acceptLegacyTeamSlug,
  createConventionTeam,
  createGithubTeam,
  createMissingProjectTeams,
  discardLegacyTeamSlug,
  previewAcceptLegacyTeamSlug,
} from "@/actions/github";
import { assignRepoToTeam } from "@/actions/projects";
import { db } from "@/db";
import { accessEvent, accessRule, accessTarget } from "@/db/schema/access";
import { githubLegacyTeamSlug, projectRepository } from "@/db/schema/github";
import { project, team } from "@/db/schema/projects";
import * as githubOrg from "@/lib/integrations/github-org";
import type { ActionResult, OrgTeam } from "@/lib/integrations/github-org";

import { createTestMember } from "./access-helpers";
import { getAdminMemberId } from "./helpers";

const current = vi.hoisted(() => ({ memberId: "" }));

vi.mock("@/lib/current-member", () => ({
  getCurrentMember: async () => ({
    id: current.memberId === "" ? await getAdminMemberId() : current.memberId,
  }),
}));
vi.mock("@/lib/integrations/github-org", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/integrations/github-org")>()),
  createOrgTeam: vi.fn(),
  listOrgTeams: vi.fn(),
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

const createdIds: string[] = [];
let nextId = 9000;

async function createEvents(targetId: string) {
  return db
    .select()
    .from(accessEvent)
    .where(
      and(
        eq(accessEvent.targetId, targetId),
        // Mapping the leaders' team adds a rule event of its own.
        eq(accessEvent.action, "create_team"),
      ),
    );
}

async function legacyRows(id: string) {
  return db
    .select()
    .from(githubLegacyTeamSlug)
    .where(eq(githubLegacyTeamSlug.id, id));
}

async function legacy(slug: string) {
  const { teamB } = await setup();
  const [row] = await db
    .insert(githubLegacyTeamSlug)
    .values({ subjectType: "team", subjectId: teamB.id, slug })
    .returning();
  return { row, teamId: teamB.id };
}

async function liveTarget(slug: string) {
  const externalId = String(Math.floor(Math.random() * 1e9));
  await db.insert(accessTarget).values({
    provider: "github",
    kind: "github_team",
    externalId,
    label: slug,
    metadata: { slug },
  });
  return externalId;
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

  describe("with a fake organization", () => {
    beforeEach(() => {
      current.memberId = "";
      createdIds.length = 0;
      vi.mocked(githubOrg.listOrgTeams).mockResolvedValue([]);
      // eslint-disable-next-line @typescript-eslint/promise-function-async
      vi.mocked(githubOrg.createOrgTeam).mockImplementation((input) => {
        nextId += 1;
        createdIds.push(String(nextId));
        return Promise.resolve({
          id: nextId,
          nodeId: `node-${String(nextId)}`,
          name: input.name,
          slug: input.name.toLowerCase().replaceAll(" ", "-"),
          parentId: null,
          privacy: "closed",
          alreadyDone: false,
        } as OrgTeam & ActionResult);
      });
    });

    it("records who created a team and rejects a malformed parent id", async () => {
      const adminId = await getAdminMemberId();
      await createGithubTeam({ name: "Nowy zespół", parentId: null });
      const events = await createEvents(createdIds[0]);
      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({
        provider: "github",
        action: "create_team",
        targetKind: "github_team",
        triggeredByMemberId: adminId,
      });
      await expect(
        createGithubTeam({ name: "Zły", parentId: "12abc" }),
      ).rejects.toThrow();
      expect(createdIds).toHaveLength(1);
    });

    it("records an event per team created for a project and for a convention team", async () => {
      const { b, teamB } = await setup();
      await createMissingProjectTeams(b.id);
      expect(createdIds.length).toBeGreaterThan(0);
      for (const id of createdIds) {
        expect(await createEvents(id)).toHaveLength(1);
      }
      const result = await createConventionTeam(teamB.id);
      expect(await createEvents(result.id)).toHaveLength(1);
    });

    it("turns a legacy slug into a rule case-insensitively and forgets it", async () => {
      const slug = `legacy-${randomUUID().slice(0, 8)}`;
      const externalId = await liveTarget(slug);
      const { row, teamId } = await legacy(slug.toUpperCase());
      await previewAcceptLegacyTeamSlug(row.id);
      await acceptLegacyTeamSlug(row.id);
      const rules = await db
        .select()
        .from(accessRule)
        .where(eq(accessRule.subjectId, teamId));
      expect(rules).toHaveLength(1);
      expect(rules[0]).toMatchObject({
        targetKind: "github_team",
        targetId: externalId,
        accessLevel: "member",
      });
      expect(await legacyRows(row.id)).toHaveLength(0);
    });

    it("refuses to map a slug without a live team and can discard it", async () => {
      const { row } = await legacy(`missing-${randomUUID().slice(0, 8)}`);
      await expect(acceptLegacyTeamSlug(row.id)).rejects.toThrow(
        "Nie znaleziono zespołu na GitHubie.",
      );
      await discardLegacyTeamSlug(row.id);
      expect(await legacyRows(row.id)).toHaveLength(0);
    });

    it("lets only the board map or discard legacy slugs", async () => {
      const slug = `auth-${randomUUID().slice(0, 8)}`;
      await liveTarget(slug);
      const { row } = await legacy(slug);
      current.memberId = await createTestMember("Zwykły", "active");
      await expect(previewAcceptLegacyTeamSlug(row.id)).rejects.toThrow();
      await expect(acceptLegacyTeamSlug(row.id)).rejects.toThrow();
      await expect(discardLegacyTeamSlug(row.id)).rejects.toThrow();
      expect(await legacyRows(row.id)).toHaveLength(1);
    });
  });
});
