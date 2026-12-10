import { describe, expect, it } from "vitest";

import { computeExpectedAccess } from "@/lib/access/expected";
import type { MemberFacts } from "@/lib/access/types";
import type { MemberStatus } from "@/lib/schemas/members";

import {
  GUILD,
  ORG,
  accessRule,
  discordRole,
  githubTeam,
  memberFacts,
  statusRule,
} from "../fixtures/access";

const guildRule = statusRule(GUILD, ["new", "active", "honorary"]);
const orgRule = statusRule(ORG, ["new", "active", "honorary"]);
const knSolvroRule = statusRule(githubTeam("kn-solvro"), ["active"]);
const honoraryRule = statusRule(discordRole("honorowi"), ["honorary"]);
const statusRules = [guildRule, orgRule, knSolvroRule, honoraryRule];

describe("computeExpectedAccess — member status (defaults from #11)", () => {
  it.each<[MemberStatus, string[]]>([
    ["new", ["discord:discord_guild:guild", "github:github_org:Solvro"]],
    [
      "active",
      [
        "discord:discord_guild:guild",
        "github:github_org:Solvro",
        "github:github_team:kn-solvro",
      ],
    ],
    [
      "honorary",
      [
        "discord:discord_guild:guild",
        "discord:discord_role:honorowi",
        "github:github_org:Solvro",
      ],
    ],
    ["inactive", []],
  ])("%s → %j", (status, expected) => {
    const grants = computeExpectedAccess(
      memberFacts("m1", { status }),
      statusRules,
    );
    expect(
      grants.map(
        ({ target }) => `${target.provider}:${target.kind}:${target.id}`,
      ),
    ).toEqual(expected);
  });

  it("labels the reason with the Polish status name", () => {
    const [grant] = computeExpectedAccess(
      memberFacts("m1", { status: "honorary" }),
      [honoraryRule],
    );
    expect(grant.reasons.map(({ label }) => label)).toEqual([
      "status: honorowy",
    ]);
  });
});

describe("computeExpectedAccess — subjects", () => {
  const facts: MemberFacts = memberFacts("m1", {
    sections: [{ id: "backend", name: "Backend" }],
    roles: [{ id: "prezes", name: "prezes" }],
    teams: [
      {
        id: "topwr-frontend",
        name: "Frontend",
        projectId: "topwr",
        projectName: "ToPWR",
      },
    ],
    projects: [{ id: "topwr", name: "ToPWR" }],
  });

  it.each([
    ["section", "backend", "sekcja Backend"],
    ["role_definition", "prezes", "rola prezes"],
    ["team", "topwr-frontend", "zespół Frontend (ToPWR)"],
    ["project", "topwr", "projekt ToPWR"],
  ] as const)(
    "%s %s grants with reason „%s”",
    (subjectType, subjectId, label) => {
      const grants = computeExpectedAccess(facts, [
        accessRule(discordRole("x"), { subjectType, subjectId }),
      ]);
      expect(grants).toHaveLength(1);
      expect(grants[0].reasons).toEqual([{ subjectType, subjectId, label }]);
    },
  );

  it.each([
    ["section", "frontend"],
    ["role_definition", "skarbnik"],
    ["team", "topwr-mobile"],
    ["project", "eventownik"],
  ] as const)("%s %s does not match", (subjectType, subjectId) => {
    expect(
      computeExpectedAccess(facts, [
        accessRule(discordRole("x"), { subjectType, subjectId }),
      ]),
    ).toEqual([]);
  });
});

describe("computeExpectedAccess — several rules for one target", () => {
  it("merges reasons into one grant", () => {
    const role = discordRole("backend");
    const grants = computeExpectedAccess(
      memberFacts("m1", {
        sections: [{ id: "backend", name: "Backend" }],
        projects: [{ id: "topwr", name: "ToPWR" }],
      }),
      [
        accessRule(role, { subjectType: "section", subjectId: "backend" }),
        accessRule(role, { subjectType: "project", subjectId: "topwr" }),
      ],
    );
    expect(grants).toHaveLength(1);
    expect(grants[0].reasons.map(({ label }) => label)).toEqual([
      "sekcja Backend",
      "projekt ToPWR",
    ]);
  });

  it.each([
    [["member", "maintainer"], "maintainer"],
    [["maintainer", "member"], "maintainer"],
    [["member", "member"], "member"],
  ])("levels %j → %s (highest wins)", (levels, expected) => {
    const team = githubTeam("topwr-leads");
    const grants = computeExpectedAccess(
      memberFacts("m1", {
        roles: [{ id: "lead", name: "Tech Lead" }],
        projects: [{ id: "topwr", name: "ToPWR" }],
      }),
      [
        accessRule(team, {
          subjectType: "role_definition",
          subjectId: "lead",
          level: levels[0],
        }),
        accessRule(team, {
          subjectType: "project",
          subjectId: "topwr",
          level: levels[1],
        }),
      ],
    );
    expect(grants[0].level).toBe(expected);
  });

  it("toPWR: leaving Frontend drops the team role but keeps the project role", () => {
    const rules = [
      accessRule(discordRole("topwr-frontend"), {
        subjectType: "team",
        subjectId: "frontend",
      }),
      accessRule(discordRole("topwr"), {
        subjectType: "project",
        subjectId: "topwr",
      }),
    ];
    const frontend = {
      id: "frontend",
      name: "Frontend",
      projectId: "topwr",
      projectName: "ToPWR",
    };
    const mobile = { ...frontend, id: "mobile", name: "Mobile" };
    const project = { id: "topwr", name: "ToPWR" };

    const before = computeExpectedAccess(
      memberFacts("m1", { teams: [frontend, mobile], projects: [project] }),
      rules,
    );
    const after = computeExpectedAccess(
      memberFacts("m1", { teams: [mobile], projects: [project] }),
      rules,
    );
    expect(before.map(({ target }) => target.id)).toEqual([
      "topwr",
      "topwr-frontend",
    ]);
    expect(after.map(({ target }) => target.id)).toEqual(["topwr"]);
  });
});
