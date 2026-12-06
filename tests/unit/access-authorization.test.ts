import { describe, expect, it } from "vitest";

import type { DelegationInput } from "@/lib/access/authorization";
import {
  canApplyOperation,
  computeDelegations,
  explainDelegation,
} from "@/lib/access/authorization";
import { targetKey } from "@/lib/access/catalog";
import type { AccessRuleInput, Requirement } from "@/lib/access/types";
import type { MemberPermissions } from "@/lib/permissions";

import {
  GUILD,
  accessRule,
  discordRole,
  statusRule,
  targetState,
} from "../fixtures/access";

const ROLE = discordRole("topwr-mobile");
const teamProjects = new Map([
  ["topwr-mobile-team", "topwr"],
  ["topwr-web-team", "topwr"],
  ["eventownik-team", "eventownik"],
]);

function input(
  rules: AccessRuleInput[],
  overrides: Partial<DelegationInput> = {},
): DelegationInput {
  return {
    rules,
    targets: [targetState(ROLE)],
    teamProjects,
    hasElevatedPermissions: () => false,
    ...overrides,
  };
}

const teamRule = (teamId: string) =>
  accessRule(ROLE, { subjectType: "team", subjectId: teamId });
const projectRule = (projectId: string) =>
  accessRule(ROLE, { subjectType: "project", subjectId: projectId });

describe("explainDelegation", () => {
  it.each<{ name: string; input: DelegationInput; expected: unknown }>([
    {
      name: "a team of the project",
      input: input([teamRule("topwr-mobile-team")]),
      expected: { delegated: true, projectId: "topwr" },
    },
    {
      name: "the project and its teams",
      input: input([
        teamRule("topwr-mobile-team"),
        teamRule("topwr-web-team"),
        projectRule("topwr"),
      ]),
      expected: { delegated: true, projectId: "topwr" },
    },
    {
      name: "one mapping to a status keeps it with the board",
      input: input([
        teamRule("topwr-mobile-team"),
        statusRule(ROLE, ["active"]),
      ]),
      expected: { delegated: false, reason: "not_project_only" },
    },
    {
      name: "a section mapping keeps it with the board",
      input: input([
        teamRule("topwr-mobile-team"),
        accessRule(ROLE, { subjectType: "section", subjectId: "mobile" }),
      ]),
      expected: { delegated: false, reason: "not_project_only" },
    },
    {
      name: "mappings to two projects",
      input: input([
        teamRule("topwr-mobile-team"),
        teamRule("eventownik-team"),
      ]),
      expected: { delegated: false, reason: "several_projects" },
    },
    {
      name: "a team that no longer exists",
      input: input([teamRule("deleted-team")]),
      expected: { delegated: false, reason: "not_project_only" },
    },
    {
      name: "delegation disabled by the board",
      input: input([teamRule("topwr-mobile-team")], {
        targets: [targetState(ROLE, { delegationDisabled: true })],
      }),
      expected: { delegated: false, reason: "disabled" },
    },
    {
      name: "a role with administrative permissions",
      input: input([teamRule("topwr-mobile-team")], {
        hasElevatedPermissions: () => true,
      }),
      expected: { delegated: false, reason: "elevated" },
    },
    {
      name: "a target no scan has seen yet",
      input: input([teamRule("topwr-mobile-team")], {
        targets: [targetState(ROLE, { seenAt: null })],
      }),
      expected: { delegated: false, reason: "unknown_target" },
    },
    {
      name: "a target missing from the catalogue",
      input: input([teamRule("topwr-mobile-team")], { targets: [] }),
      expected: { delegated: false, reason: "unknown_target" },
    },
    {
      name: "a target without rules",
      input: input([]),
      expected: { delegated: false, reason: "no_rules" },
    },
  ])("$name", ({ input: delegationInput, expected }) => {
    expect(explainDelegation(ROLE, delegationInput)).toEqual(expected);
  });

  it("never delegates the guild itself", () => {
    expect(
      explainDelegation(
        GUILD,
        input(
          [accessRule(GUILD, { subjectType: "project", subjectId: "topwr" })],
          {
            targets: [targetState(GUILD)],
          },
        ),
      ),
    ).toEqual({ delegated: false, reason: "platform" });
  });

  it("computeDelegations maps delegated targets to projects", () => {
    const other = discordRole("other");
    const delegations = computeDelegations(
      input(
        [
          teamRule("topwr-mobile-team"),
          accessRule(other, { subjectType: "section", subjectId: "backend" }),
        ],
        { targets: [targetState(ROLE), targetState(other)] },
      ),
    );
    expect([...delegations]).toEqual([[targetKey(ROLE), "topwr"]]);
  });
});

describe("canApplyOperation", () => {
  const permissions = (
    grants: string[],
    leadProjectIds: string[] = [],
  ): MemberPermissions => ({
    memberId: "actor",
    grants: new Set(grants),
    leadProjectIds,
  });

  it.each<[string, MemberPermissions, Requirement, boolean]>([
    [
      "board, org operation",
      permissions(["integrations:write"]),
      "board",
      true,
    ],
    [
      "board, delegated operation",
      permissions(["integrations:write"]),
      "project:topwr",
      true,
    ],
    ["leader, org operation", permissions([], ["topwr"]), "board", false],
    [
      "leader, own delegated target",
      permissions([], ["topwr"]),
      "project:topwr",
      true,
    ],
    [
      "leader, other project's target",
      permissions([], ["topwr"]),
      "project:eventownik",
      false,
    ],
    [
      "projects:write without integrations, delegated target",
      permissions(["projects:write"]),
      "project:topwr",
      true,
    ],
    [
      "read-only access",
      permissions(["integrations:read"]),
      "project:topwr",
      false,
    ],
  ])("%s → %s", (_name, memberPermissions, requires, expected) => {
    expect(canApplyOperation(memberPermissions, { requires })).toBe(expected);
  });
});
