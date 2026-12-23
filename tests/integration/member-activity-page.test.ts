import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { db } from "@/db";
import { githubActivityEvent, projectRepository } from "@/db/schema/github";
import { member } from "@/db/schema/members";
import { project } from "@/db/schema/projects";
import {
  getMemberActivityPage,
  getMemberActivityProjects,
} from "@/lib/members/activity";

describe("member activity page query", () => {
  let memberId: string;
  const projectIds: string[] = [];

  beforeEach(async () => {
    projectIds.length = 0;
    const [m] = await db
      .insert(member)
      .values({ fullName: "Aktywny", status: "active" })
      .returning();
    memberId = m.id;
    for (const [name, count] of [
      ["Alfa", 5],
      ["Beta", 2],
    ] as const) {
      const [proj] = await db
        .insert(project)
        .values({ name, slug: `activity-page-${name}` })
        .returning();
      projectIds.push(proj.id);
      const [repo] = await db
        .insert(projectRepository)
        .values({
          projectId: proj.id,
          githubRepoFullName: `solvro/activity-page-${name}`,
          githubRepoId: `activity-page-${name}`,
        })
        .returning();
      await db.insert(githubActivityEvent).values(
        Array.from({ length: count }, (_, index) => ({
          memberId,
          githubLogin: "aktywny",
          projectRepositoryId: repo.id,
          projectId: proj.id,
          type: "commit" as const,
          externalId: `${name}-${String(index)}`,
          occurredAt: new Date(Date.now() - index * 1000),
          url: "https://x",
        })),
      );
    }
  });

  afterEach(async () => {
    for (const id of projectIds) {
      await db.delete(project).where(eq(project.id, id));
    }
    await db.delete(member).where(eq(member.id, memberId));
  });

  it("paginates on the server and filters by project", async () => {
    const first = await getMemberActivityPage(memberId, { pageSize: 3 });
    expect(first).toMatchObject({ total: 7, page: 1, pageCount: 3 });
    expect(first.events).toHaveLength(3);
    const last = await getMemberActivityPage(memberId, {
      pageSize: 3,
      page: 99,
    });
    expect(last.page).toBe(3);
    expect(last.events).toHaveLength(1);

    const beta = await getMemberActivityPage(memberId, {
      projectId: projectIds[1],
      pageSize: 3,
    });
    expect(beta.total).toBe(2);
    expect(
      beta.events.every((event) => event.projectId === projectIds[1]),
    ).toBe(true);
  });

  it("lists only projects the member has activity in", async () => {
    const projects = await getMemberActivityProjects(memberId);
    expect(projects.map((row) => row.name)).toEqual(["Alfa", "Beta"]);
  });
});
