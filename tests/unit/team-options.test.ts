import { describe, expect, it } from "vitest";

import { teamsForProject } from "@/lib/team-options";

const teams = [
  { id: "t1", projectId: "p1" },
  { id: "t2", projectId: "p2" },
  { id: "t3", projectId: "p1" },
];

describe("teamsForProject", () => {
  it("returns only the teams of the selected project", () => {
    expect(teamsForProject(teams, "p1").map((t) => t.id)).toEqual(["t1", "t3"]);
  });

  it("returns nothing when no project is selected", () => {
    expect(teamsForProject(teams, "")).toEqual([]);
  });

  it("returns nothing for a project without teams", () => {
    expect(teamsForProject(teams, "p3")).toEqual([]);
  });
});
