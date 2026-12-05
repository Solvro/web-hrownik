import { describe, expect, it } from "vitest";

import { teamFormSchema } from "@/lib/schemas/projects";

const base = { name: "Frontend", githubTeamSlug: "", discordRoleId: "" };

describe("teamFormSchema", () => {
  it("turns empty optional fields into null", () => {
    expect(teamFormSchema.parse(base)).toEqual({
      name: "Frontend",
      githubTeamSlug: null,
      discordRoleId: null,
    });
    expect(
      teamFormSchema.parse({
        ...base,
        githubTeamSlug: "  ",
        discordRoleId: " ",
      }),
    ).toMatchObject({ githubTeamSlug: null, discordRoleId: null });
  });

  it("accepts and trims valid values", () => {
    expect(
      teamFormSchema.parse({
        name: "  Frontend ",
        githubTeamSlug: " frontend-team ",
        discordRoleId: " 123456789012345678 ",
      }),
    ).toEqual({
      name: "Frontend",
      githubTeamSlug: "frontend-team",
      discordRoleId: "123456789012345678",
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

  it.each(["abc", "12 34", "-123", "12.5"])(
    "rejects invalid Discord role id %s",
    (discordRoleId) => {
      expect(teamFormSchema.safeParse({ ...base, discordRoleId }).success).toBe(
        false,
      );
    },
  );
});
