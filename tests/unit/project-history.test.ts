import { describe, expect, it } from "vitest";

import { buildProjectHistory } from "@/lib/members/project-history";

const project = { slug: "p", name: "Projekt" };

describe("buildProjectHistory", () => {
  it("merges team roles with project-scope roles, newest first", () => {
    const history = buildProjectHistory(
      [
        {
          id: "t1",
          joinedAt: new Date("2025-01-01"),
          leftAt: null,
          team: { name: "Backend", project },
          roleDefinition: { name: "Programista" },
        },
      ],
      [
        {
          id: "r1",
          startedAt: new Date("2025-06-01"),
          endedAt: new Date("2025-09-01"),
          roleDefinition: { scope: "project", name: "Product Owner" },
          project,
        },
        {
          id: "r2",
          startedAt: new Date("2025-07-01"),
          endedAt: null,
          roleDefinition: { scope: "section", name: "Członek sekcji" },
          project: null,
        },
      ],
    );
    expect(history.map((entry) => entry.roleName)).toEqual([
      "Product Owner",
      "Programista",
    ]);
    expect(history[0]).toMatchObject({
      teamName: null,
      projectName: "Projekt",
    });
    expect(history[0]?.endedAt).toEqual(new Date("2025-09-01"));
  });
});
