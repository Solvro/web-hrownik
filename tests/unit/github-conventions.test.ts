import { describe, expect, it } from "vitest";

import {
  missingProjectTeams,
  planProjectTeams,
  toTeamSlug,
} from "@/lib/access/github-conventions";

describe("project team conventions", () => {
  it("plans a parent, one sub-team per team and a leads team", () => {
    const plan = planProjectTeams({ slug: "ToPWR" }, [
      { id: "t1", name: "Front-end" },
      { id: "t2", name: "Żółty UI/UX" },
    ]);

    expect(
      plan.map(({ kind, name, parentName }) => [kind, name, parentName]),
    ).toEqual([
      ["project", "topwr", null],
      ["team", "topwr-front-end", "topwr"],
      ["team", "topwr-zolty-ui-ux", "topwr"],
      ["leads", "topwr-leads", "topwr"],
    ]);
  });

  it("lists only what is missing, parents first", () => {
    const plan = planProjectTeams({ slug: "app" }, [
      { id: "t1", name: "Backend" },
    ]);

    expect(
      missingProjectTeams(plan, ["app", "app-leads"]).map(({ name }) => name),
    ).toEqual(["app-backend"]);
    expect(missingProjectTeams(plan, []).map(({ name }) => name)).toEqual([
      "app",
      "app-backend",
      "app-leads",
    ]);
  });

  it("gives a team called Leads no team of its own", () => {
    const plan = planProjectTeams({ slug: "app" }, [
      { id: "t1", name: "Leads" },
    ]);
    expect(plan.map(({ kind, name }) => [kind, name])).toEqual([
      ["project", "app"],
      ["leads", "app-leads"],
    ]);
  });

  it("slugifies like GitHub", () => {
    expect(toTeamSlug("  Łódź  Mobile! ")).toBe("lodz-mobile");
  });
});
