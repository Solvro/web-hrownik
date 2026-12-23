import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { db } from "@/db";
import { githubActivityEvent, projectRepository } from "@/db/schema/github";
import { member, memberEmail } from "@/db/schema/members";
import { project } from "@/db/schema/projects";
import { reattributeActivityForMember } from "@/lib/integrations/github-activity";
import {
  findMemberIdByEmail,
  findMemberIdByGithubLogin,
} from "@/lib/integrations/github-members";

describe("findMemberIdByGithubLogin", () => {
  let memberId: string;

  beforeEach(async () => {
    const [created] = await db
      .insert(member)
      .values({
        fullName: "Jan Kowalski",
        status: "active",
        githubUsername: "JanKowalski",
      })
      .returning();
    memberId = created.id;
  });

  afterEach(async () => {
    await db.delete(member).where(eq(member.id, memberId));
  });

  it("finds the member regardless of login casing", async () => {
    expect(await findMemberIdByGithubLogin("JanKowalski")).toBe(memberId);
    expect(await findMemberIdByGithubLogin("jankowalski")).toBe(memberId);
    expect(await findMemberIdByGithubLogin("JANKOWALSKI")).toBe(memberId);
  });

  it("returns null for a different login", async () => {
    expect(await findMemberIdByGithubLogin("someone-else")).toBeNull();
  });

  it("picks the oldest member when logins differ only by case", async () => {
    await db.delete(member).where(eq(member.id, memberId));
    const [first] = await db
      .insert(member)
      .values({
        fullName: "Pierwszy",
        status: "active",
        githubUsername: "JanK",
      })
      .returning();
    const [second] = await db
      .insert(member)
      .values({ fullName: "Drugi", status: "active", githubUsername: "jank" })
      .returning();
    try {
      expect(await findMemberIdByGithubLogin("JANK")).toBe(first.id);
    } finally {
      await db.delete(member).where(eq(member.id, first.id));
      await db.delete(member).where(eq(member.id, second.id));
    }
  });

  it("returns null for an empty login", async () => {
    expect(await findMemberIdByGithubLogin("  ")).toBeNull();
  });

  it("treats wildcard characters literally", async () => {
    expect(await findMemberIdByGithubLogin("Jan%")).toBeNull();
    expect(await findMemberIdByGithubLogin("Jan_owalski")).toBeNull();
  });
});

describe("reattributeActivityForMember", () => {
  let projectId: string;
  let janId: string;
  let otherId: string;
  let eventIds: string[];

  beforeEach(async () => {
    const [p] = await db
      .insert(project)
      .values({ name: "Test", slug: "test-reattr" })
      .returning();
    projectId = p.id;
    const [repo] = await db
      .insert(projectRepository)
      .values({
        projectId,
        githubRepoFullName: "solvro/test-reattr",
        githubRepoId: "1",
      })
      .returning();
    const [jan] = await db
      .insert(member)
      .values({
        fullName: "Jan Kowalski",
        status: "active",
        githubUsername: "JanKowalski",
      })
      .returning();
    const [other] = await db
      .insert(member)
      .values({ fullName: "Inny", status: "active", githubUsername: "other" })
      .returning();
    janId = jan.id;
    otherId = other.id;
    const base = {
      projectRepositoryId: repo.id,
      projectId,
      type: "commit" as const,
      occurredAt: new Date(),
      url: "https://x",
    };
    const rows = await db
      .insert(githubActivityEvent)
      .values([
        {
          ...base,
          githubLogin: "jankowalski",
          memberId: null,
          externalId: "a",
        },
        {
          ...base,
          githubLogin: "JANKOWALSKI",
          memberId: otherId,
          externalId: "b",
        },
        {
          ...base,
          githubLogin: "Jan_owalski",
          memberId: null,
          externalId: "c",
        },
      ])
      .returning();
    eventIds = rows.map((row) => row.id);
  });

  afterEach(async () => {
    await db.delete(project).where(eq(project.id, projectId));
    await db.delete(member).where(eq(member.id, janId));
    await db.delete(member).where(eq(member.id, otherId));
  });

  it("only claims unattributed events with a case-insensitively equal login", async () => {
    expect(await reattributeActivityForMember(janId, "JanKowalski")).toBe(1);
    const rows = await db.select().from(githubActivityEvent);
    const byId = new Map(rows.map((row) => [row.id, row.memberId]));
    expect(byId.get(eventIds[0])).toBe(janId);
    expect(byId.get(eventIds[1])).toBe(otherId);
    expect(byId.get(eventIds[2])).toBeNull();
  });
});

describe("findMemberIdByEmail", () => {
  let memberId: string;

  beforeEach(async () => {
    const [created] = await db
      .insert(member)
      .values({ fullName: "Anna Nowak", status: "active" })
      .returning();
    memberId = created.id;
    await db
      .insert(memberEmail)
      .values({ memberId, email: "Anna.Nowak@Example.com" });
  });

  afterEach(async () => {
    await db.delete(member).where(eq(member.id, memberId));
  });

  it("matches case-insensitively and ignores whitespace", async () => {
    expect(await findMemberIdByEmail("anna.nowak@example.com")).toBe(memberId);
    expect(await findMemberIdByEmail("  ANNA.NOWAK@EXAMPLE.COM ")).toBe(
      memberId,
    );
  });

  it("returns null for unknown or empty emails", async () => {
    expect(await findMemberIdByEmail("other@example.com")).toBeNull();
    expect(await findMemberIdByEmail("   ")).toBeNull();
  });
});
