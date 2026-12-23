import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { db } from "@/db";
import { githubActivityEvent, projectRepository } from "@/db/schema/github";
import { member } from "@/db/schema/members";
import { project } from "@/db/schema/projects";
import { getContributorRanking } from "@/lib/integrations/github-activity";

describe("getContributorRanking", () => {
  let projectId: string;
  let memberId: string;

  beforeEach(async () => {
    const [proj] = await db
      .insert(project)
      .values({ name: "Ranking test", slug: "ranking-test" })
      .returning();
    projectId = proj.id;
    const [repo] = await db
      .insert(projectRepository)
      .values({
        projectId,
        githubRepoFullName: "solvro/ranking-test",
        githubRepoId: "ranking-test",
      })
      .returning();
    const [m] = await db
      .insert(member)
      .values({ fullName: "Jan K", status: "active" })
      .returning();
    memberId = m.id;

    const rows = [
      { githubLogin: "JanK", memberId },
      { githubLogin: "JanK", memberId },
      { githubLogin: "jank", memberId },
      { githubLogin: null, memberId },
      { githubLogin: "ext", memberId: null },
      { githubLogin: "ext", memberId: null },
      { githubLogin: null, memberId: null },
      { githubLogin: null, memberId: null },
      { githubLogin: null, memberId: null },
    ];
    await db.insert(githubActivityEvent).values(
      rows.map((row, index) => ({
        ...row,
        projectRepositoryId: repo.id,
        projectId,
        type: "commit" as const,
        externalId: `sha-${String(index)}`,
        occurredAt: new Date(),
        url: "https://x",
      })),
    );
  });

  afterEach(async () => {
    await db.delete(project).where(eq(project.id, projectId));
    await db.delete(member).where(eq(member.id, memberId));
  });

  it("merges a member's rows and drops unattributed login-less ones", async () => {
    const ranking = await getContributorRanking(projectId);
    expect(ranking).toHaveLength(2);
    expect(ranking[0]).toMatchObject({ memberId, eventCount: 4 });
    expect(ranking[1]).toMatchObject({
      memberId: null,
      githubLogin: "ext",
      eventCount: 2,
    });
  });
});
