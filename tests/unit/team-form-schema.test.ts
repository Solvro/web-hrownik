import { describe, expect, it } from "vitest";

import { teamFormSchema } from "@/lib/schemas/projects";

const base = { name: "Frontend", githubTeamSlug: "" };

describe("teamFormSchema", () => {
  it("turns empty optional fields into null", () => {
    expect(teamFormSchema.parse(base)).toEqual({
      name: "Frontend",
      githubTeamSlug: null,
    });
    expect(
      teamFormSchema.parse({
        ...base,
        githubTeamSlug: "  ",
      }),
    ).toMatchObject({ githubTeamSlug: null });
  });

  it("accepts and trims valid values", () => {
    expect(
      teamFormSchema.parse({
        name: "  Frontend ",
        githubTeamSlug: " frontend-team ",
      }),
    ).toEqual({
      name: "Frontend",
      githubTeamSlug: "frontend-team",
    });
  });

  it("accepts underscores in the GitHub identifier", () => {
    expect(
      teamFormSchema.parse({ ...base, githubTeamSlug: "core_team" })
        .githubTeamSlug,
    ).toBe("core_team");
  });

  it("rejects an empty name", () => {
    expect(teamFormSchema.safeParse({ ...base, name: " " }).success).toBe(
      false,
    );
  });

  it.each(["Frontend", "front end", "-front", "zespół"])(
    "rejects invalid GitHub slug %s",
    (githubTeamSlug) => {
      expect(
        teamFormSchema.safeParse({ ...base, githubTeamSlug }).success,
      ).toBe(false);
    },
  );
});
