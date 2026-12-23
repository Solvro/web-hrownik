import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { db } from "@/db";
import { githubActivityEvent, projectRepository } from "@/db/schema/github";
import { member } from "@/db/schema/members";
import { project } from "@/db/schema/projects";
import { getContributorRanking } from "@/lib/integrations/github-activity";

describe("getContributorRanking filters", () => {
  let projectId: string;
  let repoId: string;
  let memberIds: string[] = [];

  async function insertEvents(
    login: string | null,
    memberId: string | null,
    count: number,
    prefix: string,
  ) {
    await db.insert(githubActivityEvent).values(
      Array.from({ length: count }, (_, index) => ({
        githubLogin: login,
        memberId,
        projectRepositoryId: repoId,
        projectId,
        type: "commit" as const,
        externalId: `${prefix}-${String(index)}`,
        occurredAt: new Date(),
        url: "https://x",
      })),
    );
  }

  beforeEach(async () => {
    const [proj] = await db
      .insert(project)
      .values({ name: "Ranking filters", slug: "ranking-filters-test" })
      .returning();
    projectId = proj.id;
    const [repo] = await db
      .insert(projectRepository)
      .values({
        projectId,
        githubRepoFullName: "solvro/ranking-filters-test",
        githubRepoId: "ranking-filters-test",
      })
      .returning();
    repoId = repo.id;
    const members = await db
      .insert(member)
      .values([
        { fullName: "Jan K", status: "active" },
        { fullName: "Anna Z", status: "active" },
      ])
      .returning();
    memberIds = members.map((m) => m.id);

    await insertEvents("JanK", memberIds[0] as string, 2, "jan");
    await insertEvents("AnnaZ", memberIds[1] as string, 1, "anna");
    await insertEvents("abbott", null, 5, "abbott");
    await insertEvents("dependabot[bot]", null, 4, "bot");
    await insertEvents("zeta", null, 3, "zeta");
  });

  afterEach(async () => {
    await db.delete(project).where(eq(project.id, projectId));
    await db.delete(member).where(eq(member.id, memberIds[0] as string));
    await db.delete(member).where(eq(member.id, memberIds[1] as string));
  });

  it("applies external/bot filters before the limit", async () => {
    const ranking = await getContributorRanking(projectId, undefined, 2, {
      includeExternal: false,
      includeBots: false,
    });
    expect(ranking).toHaveLength(2);
    expect(new Set(ranking.map((entry) => entry.memberId))).toEqual(
      new Set(memberIds),
    );
    expect(ranking[0]?.eventCount).toBe(2);
  });

  it("keeps 'abbott' but drops [bot] logins when bots are excluded", async () => {
    const ranking = await getContributorRanking(projectId, undefined, 10, {
      includeExternal: true,
      includeBots: false,
    });
    const logins = ranking.map((entry) => entry.githubLogin);
    expect(logins).toContain("abbott");
    expect(logins).not.toContain("dependabot[bot]");
  });

  it("includes [bot] logins when bots are allowed", async () => {
    const ranking = await getContributorRanking(projectId, undefined, 10, {
      includeExternal: true,
      includeBots: true,
    });
    expect(ranking.map((entry) => entry.githubLogin)).toContain(
      "dependabot[bot]",
    );
  });

  it("drops unattributed login-less rows but keeps member ones", async () => {
    await insertEvents(null, memberIds[0] as string, 1, "jan-null");
    await insertEvents(null, null, 3, "null-null");
    const ranking = await getContributorRanking(projectId, undefined, 10, {
      includeExternal: false,
      includeBots: false,
    });
    const jan = ranking.find(
      (entry) => entry.memberId === (memberIds[0] as string),
    );
    expect(jan?.eventCount).toBe(3);
    expect(
      ranking.some(
        (entry) => entry.memberId === null && entry.githubLogin === null,
      ),
    ).toBe(false);
  });
});
