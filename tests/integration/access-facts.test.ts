import { and, eq } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";

import { db } from "@/db";
import { boardTerm } from "@/db/schema/boards";
import { project, team, teamMember } from "@/db/schema/projects";
import { roleAssignment, roleDefinition } from "@/db/schema/roles";
import { loadMemberFacts } from "@/lib/access/facts";

import { createTestMember } from "./access-helpers";
import { resetMembersAndSections } from "./helpers";

async function role(scope: "board" | "project_team" | "project", name: string) {
  const found = await db.query.roleDefinition.findFirst({
    where: and(eq(roleDefinition.scope, scope), eq(roleDefinition.name, name)),
  });
  if (found === undefined) {
    throw new Error(`Role ${name} was not seeded.`);
  }
  return found;
}

describe("loadMemberFacts", () => {
  let memberId: string;

  beforeAll(async () => {
    const sections = await resetMembersAndSections();
    memberId = await createTestMember("Jan Kowalski", "honorary", [
      sections.Backend,
    ]);
    const suffix = randomUUID().slice(0, 8);
    const projects = await db
      .insert(project)
      .values([
        { name: "Aktywny", slug: `facts-active-${suffix}` },
        {
          name: "Wstrzymany",
          slug: `facts-suspended-${suffix}`,
          status: "suspended",
        },
        {
          name: "Zakończony",
          slug: `facts-completed-${suffix}`,
          status: "completed",
        },
      ])
      .returning();
    const [active, suspended, completed] = projects;
    const teams = await db
      .insert(team)
      .values([
        { projectId: active.id, name: "Frontend" },
        { projectId: active.id, name: "Mobile" },
        { projectId: suspended.id, name: "Backend" },
        { projectId: completed.id, name: "Stary" },
      ])
      .returning();
    const techLead = await role("project_team", "Tech Lead");
    const developer = await role("project_team", "programista");
    await db.insert(teamMember).values([
      { teamId: teams[0].id, memberId, roleDefinitionId: techLead.id },
      {
        teamId: teams[1].id,
        memberId,
        roleDefinitionId: developer.id,
        leftAt: new Date(),
      },
      { teamId: teams[2].id, memberId, roleDefinitionId: developer.id },
      { teamId: teams[3].id, memberId, roleDefinitionId: developer.id },
    ]);

    const owner = await role("project", "Product Owner");
    const president = await role("board", "prezes");
    const secretary = await role("board", "sekretarz");
    const settings = await db.query.boardSettings.findFirst();
    const [oldTerm] = await db
      .insert(boardTerm)
      .values({ name: `Stara kadencja ${suffix}` })
      .returning();
    await db.insert(roleAssignment).values([
      { memberId, roleDefinitionId: owner.id, projectId: completed.id },
      {
        memberId,
        roleDefinitionId: president.id,
        boardTermId: settings?.activeBoardTermId ?? null,
      },
      { memberId, roleDefinitionId: secretary.id, boardTermId: oldTerm.id },
      {
        memberId,
        roleDefinitionId: secretary.id,
        boardTermId: settings?.activeBoardTermId ?? null,
        endedAt: new Date(),
      },
    ]);
  });

  it("collects what rules can match on, respecting terms and project status", async () => {
    const [facts] = await loadMemberFacts(db, [memberId]);
    expect(facts.status).toBe("honorary");
    expect(facts.sections.map(({ name }) => name)).toEqual(["Backend"]);
    expect(facts.teams.map(({ name }) => name).toSorted()).toEqual([
      "Backend",
      "Frontend",
    ]);
    expect(facts.projects.map(({ name }) => name).toSorted()).toEqual([
      "Aktywny",
      "Wstrzymany",
    ]);
    expect(facts.roles.map(({ name }) => name).toSorted()).toEqual([
      "Tech Lead",
      "członek",
      "prezes",
      "programista",
    ]);
  });

  it("returns nothing for no or unknown members", async () => {
    expect(await loadMemberFacts(db, [])).toEqual([]);
    expect(await loadMemberFacts(db, ["missing"])).toEqual([]);
  });

  it("loads everyone with 'all'", async () => {
    const all = await loadMemberFacts(db, "all");
    expect(all.map((facts) => facts.memberId)).toContain(memberId);
  });
});
