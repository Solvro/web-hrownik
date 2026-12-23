import { describe, expect, it } from "vitest";

import { targetKey } from "@/lib/access/catalog";
import { computeExpectedAccessForMembers } from "@/lib/access/expected";
import type { PlanContext } from "@/lib/access/plan";
import {
  computeFindings,
  fingerprintPlan,
  isExecutable,
  planOperations,
  planUnknownAccountRemovals,
  requirementFor,
} from "@/lib/access/plan";
import type {
  AccessRuleInput,
  AccountState,
  MemberFacts,
  PlannedOperation,
} from "@/lib/access/types";

import {
  GUILD,
  NOW,
  ORG,
  accessRule,
  account,
  discordRole,
  exception,
  fullPlanInput,
  githubTeam,
  memberFacts,
  membership,
  planContext,
  statusRule,
  targetState,
} from "../fixtures/access";

const BACKEND_ROLE = discordRole("backend");
const HONORARY_ROLE = discordRole("honorowi");
const KN_SOLVRO = githubTeam("kn-solvro");

const rules: AccessRuleInput[] = [
  statusRule(GUILD, ["new", "active", "honorary"]),
  statusRule(HONORARY_ROLE, ["honorary"]),
  accessRule(BACKEND_ROLE, { subjectType: "section", subjectId: "backend" }),
  statusRule(ORG, ["new", "active", "honorary"]),
  statusRule(KN_SOLVRO, ["active"]),
  accessRule(githubTeam("topwr-leads"), {
    subjectType: "project",
    subjectId: "topwr",
    level: "maintainer",
  }),
];

const backend = { sections: [{ id: "backend", name: "Backend" }] };
const discordAccount = account("a1", { memberId: "m1" });
const githubAccount = account("g1", { memberId: "m1", provider: "github" });

function topwrTeam(id: string) {
  return { id, name: id, projectId: "topwr", projectName: "ToPWR" };
}

function renameMember(
  operations: readonly PlannedOperation[],
  from: string,
  to: string,
) {
  return operations.map((operation) =>
    operation.memberId === from ? { ...operation, memberId: to } : operation,
  );
}

/** Short, readable form of a plan for table assertions. */
function describeOperations(operations: readonly PlannedOperation[]) {
  return operations.map((operation) => {
    const level = operation.level === null ? "" : `@${operation.level}`;
    const precondition =
      operation.precondition === null ? "" : ` [${operation.precondition}]`;
    return `${operation.kind} ${operation.target.id}${level}${precondition}`;
  });
}

function planFull(
  provider: "discord" | "github",
  facts: MemberFacts[],
  overrides: Partial<PlanContext>,
) {
  const context = planContext(provider, rules, overrides);
  return planOperations(
    fullPlanInput(
      context,
      computeExpectedAccessForMembers(facts, rules),
      facts.map(({ memberId }) => memberId),
    ),
  );
}

describe("planOperations (full) — Discord", () => {
  const inGuild = membership("a1", GUILD);

  it.each<{
    name: string;
    facts: MemberFacts;
    context: Partial<PlanContext>;
    expected: string[];
  }>([
    {
      name: "active member outside the guild gets an invite; roles wait for it",
      facts: memberFacts("m1", backend),
      context: { accounts: [discordAccount] },
      expected: ["invite guild", "add backend [awaiting_membership]"],
    },
    {
      name: "missing mapped role is added",
      facts: memberFacts("m1", backend),
      context: { accounts: [discordAccount], memberships: [inGuild] },
      expected: ["add backend"],
    },
    {
      name: "nothing to do when the state matches",
      facts: memberFacts("m1", backend),
      context: {
        accounts: [discordAccount],
        memberships: [inGuild, membership("a1", BACKEND_ROLE)],
      },
      expected: [],
    },
    {
      name: "a role nobody maps is never touched",
      facts: memberFacts("m1"),
      context: {
        accounts: [discordAccount],
        memberships: [inGuild, membership("a1", discordRole("unmapped"))],
      },
      expected: [],
    },
    {
      name: "a mapped role without a reason is removed",
      facts: memberFacts("m1"),
      context: {
        accounts: [discordAccount],
        memberships: [inGuild, membership("a1", BACKEND_ROLE)],
      },
      expected: ["remove backend"],
    },
    {
      name: "inactive member leaves the server (roles go with it)",
      facts: memberFacts("m1", { ...backend, status: "inactive" }),
      context: {
        accounts: [discordAccount],
        memberships: [inGuild, membership("a1", HONORARY_ROLE)],
      },
      expected: ["remove_from_platform guild"],
    },
    {
      name: "bots are never removed",
      facts: memberFacts("m1", { status: "inactive" }),
      context: {
        accounts: [account("a1", { memberId: "m1", isBot: true })],
        memberships: [inGuild, membership("a1", HONORARY_ROLE)],
      },
      expected: [],
    },
    {
      name: "owners are never removed",
      facts: memberFacts("m1", { status: "inactive" }),
      context: {
        accounts: [account("a1", { memberId: "m1", isOwner: true })],
        memberships: [inGuild],
      },
      expected: [],
    },
    {
      name: "keep on the guild protects the whole platform",
      facts: memberFacts("m1", { status: "inactive" }),
      context: {
        accounts: [discordAccount],
        memberships: [inGuild, membership("a1", HONORARY_ROLE)],
        exceptions: [
          exception({ kind: "keep", target: GUILD, memberId: "m1" }),
        ],
      },
      expected: [],
    },
    {
      name: "keep on an account works like keep on its member",
      facts: memberFacts("m1", { status: "inactive" }),
      context: {
        accounts: [discordAccount],
        memberships: [inGuild],
        exceptions: [
          exception({ kind: "keep", target: GUILD, accountId: "a1" }),
        ],
      },
      expected: [],
    },
    {
      name: "keep on one role keeps only that role",
      facts: memberFacts("m1"),
      context: {
        accounts: [discordAccount],
        memberships: [
          inGuild,
          membership("a1", BACKEND_ROLE),
          membership("a1", HONORARY_ROLE),
        ],
        exceptions: [
          exception({ kind: "keep", target: BACKEND_ROLE, memberId: "m1" }),
        ],
      },
      expected: ["remove honorowi"],
    },
    {
      name: "an expired exception no longer applies",
      facts: memberFacts("m1", { status: "inactive" }),
      context: {
        accounts: [discordAccount],
        memberships: [inGuild],
        exceptions: [
          exception({
            kind: "keep",
            target: GUILD,
            memberId: "m1",
            expiresAt: new Date(NOW.getTime() - 1000),
          }),
        ],
      },
      expected: ["remove_from_platform guild"],
    },
    {
      name: "skip on the guild stops every grant on the platform",
      facts: memberFacts("m1", backend),
      context: {
        accounts: [discordAccount],
        exceptions: [
          exception({ kind: "skip", target: GUILD, memberId: "m1" }),
        ],
      },
      expected: [],
    },
    {
      name: "skip on a role stops only that role",
      facts: memberFacts("m1", backend),
      context: {
        accounts: [discordAccount],
        memberships: [inGuild],
        exceptions: [
          exception({ kind: "skip", target: BACKEND_ROLE, memberId: "m1" }),
        ],
      },
      expected: [],
    },
    {
      name: "an exception never grants a mapped role",
      facts: memberFacts("m1"),
      context: {
        accounts: [discordAccount],
        memberships: [inGuild],
        exceptions: [
          exception({ kind: "keep", target: BACKEND_ROLE, memberId: "m1" }),
        ],
      },
      expected: [],
    },
    {
      name: "without a linked account Discord can still create an invite link",
      facts: memberFacts("m1", backend),
      context: {},
      expected: ["invite guild", "add backend [missing_identity]"],
    },
    {
      name: "a role deleted on Discord can't be granted",
      facts: memberFacts("m1", backend),
      context: {
        accounts: [discordAccount],
        memberships: [inGuild],
        targets: [targetState(BACKEND_ROLE, { deletedAt: NOW })],
      },
      expected: ["add backend [target_missing]"],
    },
    {
      name: "a role above the bot can't be granted",
      facts: memberFacts("m1", backend),
      context: {
        accounts: [discordAccount],
        memberships: [inGuild],
        targets: [targetState(BACKEND_ROLE, { manageable: false })],
      },
      expected: ["add backend [not_manageable]"],
    },
  ])("$name", ({ facts, context, expected }) => {
    expect(describeOperations(planFull("discord", [facts], context))).toEqual(
      expected,
    );
  });
});

describe("planOperations (full) — GitHub", () => {
  const inOrg = membership("g1", ORG);
  const topwr = { projects: [{ id: "topwr", name: "ToPWR" }] };

  it.each<{
    name: string;
    facts: MemberFacts;
    context: Partial<PlanContext>;
    expected: string[];
  }>([
    {
      name: "active member in the org but not in KN Solvro",
      facts: memberFacts("m1"),
      context: { accounts: [githubAccount], memberships: [inOrg] },
      expected: ["add kn-solvro"],
    },
    {
      name: "a team grant for a non-member also sends the org invitation",
      facts: memberFacts("m1"),
      context: { accounts: [githubAccount] },
      expected: ["invite Solvro", "add kn-solvro [sends_invite]"],
    },
    {
      name: "without a linked account nothing can be sent",
      facts: memberFacts("m1"),
      context: {},
      expected: [
        "invite Solvro [missing_identity]",
        "add kn-solvro [missing_identity]",
      ],
    },
    {
      name: "a pending invitation is left alone",
      facts: memberFacts("m1", { status: "new" }),
      context: {
        accounts: [githubAccount],
        memberships: [
          membership("g1", ORG, {
            state: "invited",
            expiresAt: new Date(NOW.getTime() + 86_400_000),
          }),
        ],
      },
      expected: [],
    },
    {
      name: "an expired invitation is sent again",
      facts: memberFacts("m1", { status: "new" }),
      context: {
        accounts: [githubAccount],
        memberships: [
          membership("g1", ORG, {
            state: "invited",
            expiresAt: new Date(NOW.getTime() - 1),
          }),
        ],
      },
      expected: ["invite Solvro"],
    },
    {
      name: "a failed invitation (2FA) is sent again",
      facts: memberFacts("m1", { status: "new" }),
      context: {
        accounts: [githubAccount],
        memberships: [membership("g1", ORG, { state: "invite_failed" })],
      },
      expected: ["invite Solvro"],
    },
    {
      name: "an invitation of someone no longer expected is cancelled",
      facts: memberFacts("m1", { status: "inactive" }),
      context: {
        accounts: [githubAccount],
        memberships: [membership("g1", ORG, { state: "invited" })],
      },
      expected: ["cancel_invite Solvro"],
    },
    {
      name: "honorary member leaves KN Solvro but stays in the org",
      facts: memberFacts("m1", { status: "honorary" }),
      context: {
        accounts: [githubAccount],
        memberships: [inOrg, membership("g1", KN_SOLVRO, { level: "member" })],
      },
      expected: ["remove kn-solvro"],
    },
    {
      name: "a manually granted maintainer is lowered to the mapped level",
      facts: memberFacts("m1"),
      context: {
        accounts: [githubAccount],
        memberships: [
          inOrg,
          membership("g1", KN_SOLVRO, { level: "maintainer" }),
        ],
      },
      expected: ["set_level kn-solvro"],
    },
    {
      name: "a lead gets the maintainer level from the mapping",
      facts: memberFacts("m1", topwr),
      context: {
        accounts: [githubAccount],
        memberships: [
          inOrg,
          membership("g1", KN_SOLVRO),
          membership("g1", githubTeam("topwr-leads"), { level: "member" }),
        ],
      },
      expected: ["set_level topwr-leads@maintainer"],
    },
  ])("$name", ({ facts, context, expected }) => {
    expect(describeOperations(planFull("github", [facts], context))).toEqual(
      expected,
    );
  });

  it("requires the board for org operations and the project for delegated teams", () => {
    const operations = planFull("github", [memberFacts("m1", topwr)], {
      accounts: [githubAccount],
      delegations: new Map([[targetKey(githubTeam("topwr-leads")), "topwr"]]),
    });
    expect(
      operations.map((operation) => [operation.target.id, operation.requires]),
    ).toEqual([
      ["Solvro", "board"],
      // Sends an org invitation, so the board has to approve it.
      ["kn-solvro", "board"],
      ["topwr-leads", "board"],
    ]);

    const inOrgOperations = planFull("github", [memberFacts("m1", topwr)], {
      accounts: [githubAccount],
      memberships: [inOrg, membership("g1", KN_SOLVRO)],
      delegations: new Map([[targetKey(githubTeam("topwr-leads")), "topwr"]]),
    });
    expect(inOrgOperations.map((operation) => operation.requires)).toEqual([
      "project:topwr",
    ]);
  });
});

describe("planOperations (delta)", () => {
  function planDelta(
    provider: "discord" | "github",
    before: MemberFacts[],
    after: MemberFacts[],
    context: Partial<PlanContext> & { accountsBefore?: AccountState[] },
    memberIds = ["m1"],
  ) {
    return describeOperations(
      planOperations({
        ...planContext(provider, rules, context),
        scope: "delta",
        memberIds,
        before: computeExpectedAccessForMembers(before, rules),
        after: computeExpectedAccessForMembers(after, rules),
        accountsBefore: context.accountsBefore,
      }),
    );
  }

  const discordState = {
    accounts: [discordAccount],
    memberships: [membership("a1", GUILD)],
  };

  it.each<{
    name: string;
    provider: "discord" | "github";
    before: MemberFacts["status"];
    after: MemberFacts["status"];
    context: Partial<PlanContext>;
    expected: string[];
  }>([
    {
      name: "active → honorary adds the honorary role",
      provider: "discord",
      before: "active",
      after: "honorary",
      context: discordState,
      expected: ["add honorowi"],
    },
    {
      name: "honorary → inactive removes from the server",
      provider: "discord",
      before: "honorary",
      after: "inactive",
      context: {
        ...discordState,
        memberships: [membership("a1", GUILD), membership("a1", HONORARY_ROLE)],
      },
      expected: ["remove_from_platform guild"],
    },
    {
      name: "inactive → active invites back to the server",
      provider: "discord",
      before: "inactive",
      after: "active",
      context: { accounts: [discordAccount] },
      expected: ["invite guild"],
    },
    {
      name: "active → honorary removes KN Solvro on GitHub",
      provider: "github",
      before: "active",
      after: "honorary",
      context: {
        accounts: [githubAccount],
        memberships: [membership("g1", ORG), membership("g1", KN_SOLVRO)],
      },
      expected: ["remove kn-solvro"],
    },
    {
      name: "inactive → active with a pending invitation adds the team only",
      provider: "github",
      before: "inactive",
      after: "active",
      context: {
        accounts: [githubAccount],
        memberships: [membership("g1", ORG, { state: "invited" })],
      },
      expected: ["add kn-solvro [sends_invite]"],
    },
  ])("$name", ({ provider, before, after, context, expected }) => {
    expect(
      planDelta(
        provider,
        [memberFacts("m1", { status: before })],
        [memberFacts("m1", { status: after })],
        context,
      ),
    ).toEqual(expected);
  });

  it("leaves unrelated discrepancies out of the preview", () => {
    // Missing the Backend role is an old discrepancy; the mutation only
    // changes the status.
    expect(
      planDelta(
        "discord",
        [memberFacts("m1", { ...backend, status: "active" })],
        [memberFacts("m1", { ...backend, status: "honorary" })],
        discordState,
      ),
    ).toEqual(["add honorowi"]);
  });

  it("plans nothing when the platform already matches the new state", () => {
    expect(
      planDelta(
        "discord",
        [memberFacts("m1", { status: "active" })],
        [memberFacts("m1", { status: "honorary" })],
        {
          ...discordState,
          memberships: [
            membership("a1", GUILD),
            membership("a1", HONORARY_ROLE),
          ],
        },
      ),
    ).toEqual([]);
  });

  it("keeps a role while another reason remains", () => {
    const role = discordRole("topwr");
    const projectRules = [
      ...rules,
      accessRule(role, { subjectType: "team", subjectId: "frontend" }),
      accessRule(role, { subjectType: "team", subjectId: "mobile" }),
    ];
    expect(
      describeOperations(
        planOperations({
          ...planContext("discord", projectRules, {
            ...discordState,
            memberships: [membership("a1", GUILD), membership("a1", role)],
          }),
          scope: "delta",
          memberIds: ["m1"],
          before: computeExpectedAccessForMembers(
            [
              memberFacts("m1", {
                teams: [topwrTeam("frontend"), topwrTeam("mobile")],
              }),
            ],
            projectRules,
          ),
          after: computeExpectedAccessForMembers(
            [memberFacts("m1", { teams: [topwrTeam("mobile")] })],
            projectRules,
          ),
        }),
      ),
    ).toEqual([]);
  });

  it("deleting a member removes what its account held", () => {
    expect(
      planDelta("discord", [memberFacts("m1", backend)], [], {
        // The account was unlinked by the deletion (FK set null).
        accounts: [account("a1")],
        accountsBefore: [discordAccount],
        memberships: [membership("a1", GUILD), membership("a1", BACKEND_ROLE)],
      }),
    ).toEqual(["remove_from_platform guild"]);
  });

  it("swapping accounts removes the old one and invites the new one", () => {
    expect(
      planDelta(
        "github",
        [memberFacts("m1", { status: "new" })],
        [memberFacts("m1", { status: "new" })],
        {
          accounts: [
            account("g1", { provider: "github" }),
            account("g2", { provider: "github", memberId: "m1" }),
          ],
          accountsBefore: [githubAccount],
          memberships: [membership("g1", ORG)],
        },
      ),
    ).toEqual(["remove_from_platform Solvro", "invite Solvro"]);
  });

  it("a created member is compared with nothing", () => {
    expect(
      planDelta("github", [], [memberFacts("m1", { status: "new" })], {}),
    ).toEqual(["invite Solvro [missing_identity]"]);
  });

  it("removing the last rule leaves current holders alone", () => {
    const withoutBackendRule = rules.filter(
      (rule) => targetKey(rule.target) !== targetKey(BACKEND_ROLE),
    );
    const context = planContext("discord", withoutBackendRule, {
      ...discordState,
      memberships: [membership("a1", GUILD), membership("a1", BACKEND_ROLE)],
    });
    expect(
      planOperations({
        ...context,
        scope: "delta",
        memberIds: ["m1"],
        before: computeExpectedAccessForMembers(
          [memberFacts("m1", backend)],
          rules,
        ),
        after: computeExpectedAccessForMembers(
          [memberFacts("m1", backend)],
          withoutBackendRule,
        ),
      }),
    ).toEqual([]);
  });
});

describe("planUnknownAccountRemovals", () => {
  it.each<{ name: string; account: AccountState; expected: string | null }>([
    {
      name: "member of the guild",
      account: account("x"),
      expected: "remove_from_platform",
    },
    { name: "bot", account: account("x", { isBot: true }), expected: null },
    { name: "owner", account: account("x", { isOwner: true }), expected: null },
  ])("$name", ({ account: candidate, expected }) => {
    const context = planContext("discord", rules, {
      accounts: [candidate],
      memberships: [membership("x", GUILD)],
    });
    expect(
      planUnknownAccountRemovals(context, candidate)[0]?.kind ?? null,
    ).toBe(expected);
  });

  it("cancels a pending invitation instead", () => {
    const candidate = account("x", { provider: "github" });
    const context = planContext("github", rules, {
      accounts: [candidate],
      memberships: [membership("x", ORG, { state: "invited" })],
    });
    expect(planUnknownAccountRemovals(context, candidate)[0]?.kind).toBe(
      "cancel_invite",
    );
  });
});

describe("isExecutable", () => {
  it.each([
    [null, true],
    ["sends_invite", true],
    ["missing_identity", false],
    ["awaiting_membership", false],
    ["target_missing", false],
    ["not_manageable", false],
  ] as const)("precondition %s → %s", (precondition, expected) => {
    const [operation] = planFull("discord", [memberFacts("m1", backend)], {
      accounts: [discordAccount],
      memberships: [membership("a1", GUILD)],
    });
    expect(isExecutable({ ...operation, precondition })).toBe(expected);
  });
});

describe("fingerprintPlan", () => {
  const operations = planFull(
    "github",
    [memberFacts("m1"), memberFacts("m2")],
    {
      accounts: [
        githubAccount,
        account("g2", { provider: "github", memberId: "m2" }),
      ],
    },
  );

  it("is deterministic and independent of order", () => {
    expect(operations).toHaveLength(4);
    expect(fingerprintPlan(operations)).toBe(
      fingerprintPlan(operations.toReversed()),
    );
  });

  it("changes when an operation changes", () => {
    const changed = operations.map((operation, index) =>
      index === 0 ? { ...operation, level: "maintainer" } : operation,
    );
    expect(fingerprintPlan(changed)).not.toBe(fingerprintPlan(operations));
    expect(fingerprintPlan(operations.slice(1))).not.toBe(
      fingerprintPlan(operations),
    );
  });

  it("changes when the approval requirement changes", () => {
    const changed = operations.map((operation) => ({
      ...operation,
      requires: "project:topwr" as const,
    }));
    expect(fingerprintPlan(changed)).not.toBe(fingerprintPlan(operations));
  });

  it("hashes members created by the mutation by their alias", () => {
    expect(
      fingerprintPlan(
        renameMember(operations, "m1", "first-uuid"),
        new Map([["first-uuid", "created:0"]]),
      ),
    ).toBe(
      fingerprintPlan(
        renameMember(operations, "m1", "second-uuid"),
        new Map([["second-uuid", "created:0"]]),
      ),
    );
    expect(
      fingerprintPlan(renameMember(operations, "m1", "first-uuid")),
    ).not.toBe(fingerprintPlan(renameMember(operations, "m1", "second-uuid")));
  });

  it("ignores reason wording", () => {
    const relabelled = operations.map((operation) => ({
      ...operation,
      reasons: ["inny opis"],
    }));
    expect(fingerprintPlan(relabelled)).toBe(fingerprintPlan(operations));
  });

  it("orders plans per member with the platform first", () => {
    expect(describeOperations(operations)).toEqual([
      "invite Solvro",
      "add kn-solvro [sends_invite]",
      "invite Solvro",
      "add kn-solvro [sends_invite]",
    ]);
    expect(operations.map(({ memberId }) => memberId)).toEqual([
      "m1",
      "m1",
      "m2",
      "m2",
    ]);
  });
});

describe("planOperations — root gating, protection and unscanned targets", () => {
  const topwrRules: AccessRuleInput[] = [
    statusRule(ORG, ["new", "active", "honorary"]),
    accessRule(githubTeam("topwr-mobile"), {
      subjectType: "team",
      subjectId: "mobile",
    }),
  ];
  const mobile = { teams: [topwrTeam("mobile")] };

  it("reactivating a ToPWR member shows the team grant too, waiting for the org", () => {
    const operations = planOperations({
      ...planContext("github", topwrRules, {
        accounts: [githubAccount],
      }),
      scope: "delta",
      memberIds: ["m1"],
      before: computeExpectedAccessForMembers(
        [memberFacts("m1", { ...mobile, status: "inactive" })],
        topwrRules,
      ),
      after: computeExpectedAccessForMembers(
        [memberFacts("m1", { ...mobile, status: "active" })],
        topwrRules,
      ),
    });
    expect(describeOperations(operations)).toEqual([
      "invite Solvro",
      "add topwr-mobile [sends_invite]",
    ]);
  });

  it.each<{ name: string; account: AccountState; expected: string[] }>([
    {
      name: "an owner keeps a higher level",
      account: account("g1", {
        provider: "github",
        memberId: "m1",
        isOwner: true,
      }),
      expected: [],
    },
    {
      name: "a regular account is lowered",
      account: githubAccount,
      expected: ["set_level kn-solvro"],
    },
  ])("demotion: $name", ({ account: candidate, expected }) => {
    expect(
      describeOperations(
        planFull("github", [memberFacts("m1")], {
          accounts: [candidate],
          memberships: [
            membership("g1", ORG),
            membership("g1", KN_SOLVRO, { level: "maintainer" }),
          ],
        }),
      ),
    ).toEqual(expected);
  });

  it("a keep exception blocks demotion but not promotion", () => {
    const leadRules = [
      ...rules.filter((rule) => rule.target.id !== "topwr-leads"),
      accessRule(KN_SOLVRO, {
        subjectType: "project",
        subjectId: "topwr",
        level: "maintainer",
      }),
    ];
    const keep = exception({ kind: "keep", target: KN_SOLVRO, memberId: "m1" });
    const plan = (facts: MemberFacts, level: string) =>
      describeOperations(
        planOperations(
          fullPlanInput(
            planContext("github", leadRules, {
              accounts: [githubAccount],
              memberships: [
                membership("g1", ORG),
                membership("g1", KN_SOLVRO, { level }),
              ],
              exceptions: [keep],
            }),
            computeExpectedAccessForMembers([facts], leadRules),
            ["m1"],
          ),
        ),
      );
    expect(plan(memberFacts("m1"), "maintainer")).toEqual([]);
    expect(
      plan(
        memberFacts("m1", { projects: [{ id: "topwr", name: "ToPWR" }] }),
        "member",
      ),
    ).toEqual(["set_level kn-solvro@maintainer"]);
  });

  it.each([
    ["never scanned", targetState(KN_SOLVRO, { seenAt: null })],
    ["missing from the catalogue", null],
  ])("a target %s can't be granted", (_name, state) => {
    expect(
      describeOperations(
        planFull("github", [memberFacts("m1")], {
          accounts: [githubAccount],
          memberships: [membership("g1", ORG)],
          targets: state === null ? [] : [state],
        }),
      ),
    ).toEqual(["add kn-solvro [not_manageable]"]);
  });

  it("an old account leaves the org even when no rule targets the org", () => {
    const teamOnly = rules.filter((rule) => rule.target.kind === "github_team");
    expect(
      describeOperations(
        planOperations({
          ...planContext("github", teamOnly, {
            accounts: [account("g1", { provider: "github" })],
            memberships: [membership("g1", ORG), membership("g1", KN_SOLVRO)],
          }),
          scope: "delta",
          memberIds: ["m1"],
          accountsBefore: [githubAccount],
          before: computeExpectedAccessForMembers(
            [memberFacts("m1")],
            teamOnly,
          ),
          after: [],
        }),
      ),
    ).toEqual(["remove_from_platform Solvro"]);
  });
});

describe("computeFindings — alternatives", () => {
  it("a pending invitation can be sent again or cancelled, but isn't planned", () => {
    const input = fullPlanInput(
      planContext("github", rules, {
        accounts: [githubAccount],
        memberships: [
          membership("g1", ORG, {
            state: "invited",
            expiresAt: new Date(NOW.getTime() + 1000),
          }),
        ],
      }),
      computeExpectedAccessForMembers(
        [memberFacts("m1", { status: "new" })],
        rules,
      ),
      ["m1"],
    );
    const [finding] = computeFindings(input);
    expect(finding.operation).toBeNull();
    expect(describeOperations(finding.alternatives)).toEqual([
      "invite Solvro",
      "cancel_invite Solvro",
    ]);
    expect(planOperations(input)).toEqual([]);
  });

  it("an expired invitation is resent, or can be withdrawn", () => {
    const [finding] = computeFindings(
      fullPlanInput(
        planContext("github", rules, {
          accounts: [githubAccount],
          memberships: [
            membership("g1", ORG, {
              state: "invited",
              expiresAt: new Date(NOW.getTime() - 1000),
            }),
          ],
        }),
        computeExpectedAccessForMembers(
          [memberFacts("m1", { status: "new" })],
          rules,
        ),
        ["m1"],
      ),
    );
    expect(finding.operation?.kind).toBe("invite");
    expect(describeOperations(finding.alternatives)).toEqual([
      "cancel_invite Solvro",
    ]);
  });
});

describe("requirementFor", () => {
  const repo = {
    provider: "github" as const,
    kind: "github_repo" as const,
    id: "topwr-app",
  };
  const team = githubTeam("topwr-mobile");
  const draft = {
    provider: "github" as const,
    kind: "set_target_permission" as const,
    target: repo,
    account: null,
    memberId: null,
    level: "push",
    previousLevel: null,
    precondition: null,
    reasons: [],
  };

  it("target-to-target grants follow the grantee's delegation", () => {
    const delegations = new Map([[targetKey(team), "topwr"]]);
    expect(requirementFor({ delegations }, { ...draft, grantee: team })).toBe(
      "project:topwr",
    );
    expect(requirementFor({ delegations }, { ...draft, grantee: null })).toBe(
      "board",
    );
  });
});

describe("shared drives", () => {
  const MAIN = {
    provider: "google_drive" as const,
    kind: "drive" as const,
    id: "main",
  };
  const FINANCE = { ...MAIN, id: "finance" };
  const driveRules = [
    accessRule(MAIN, {
      subjectType: "member_status",
      statuses: ["active"],
      level: "writer",
    }),
  ];
  const person = account("d1", { memberId: "m1", provider: "google_drive" });
  const plan = (status: "active" | "inactive", level: string, target = MAIN) =>
    planOperations(
      fullPlanInput(
        planContext("google_drive", driveRules, {
          accounts: [person],
          memberships: [membership("d1", target, { level })],
        }),
        computeExpectedAccessForMembers(
          [memberFacts("m1", { status })],
          driveRules,
        ),
        ["m1"],
      ),
    );

  it("raises and lowers levels below manager", () => {
    expect(describeOperations(plan("active", "reader"))).toEqual([
      "set_level main@writer",
    ]);
    expect(describeOperations(plan("active", "fileOrganizer"))).toEqual([
      "set_level main@writer",
    ]);
    expect(describeOperations(plan("inactive", "writer"))).toEqual([
      "remove main",
    ]);
  });

  it("never lowers or removes a drive manager", () => {
    expect(plan("active", "organizer")).toEqual([]);
    expect(plan("inactive", "organizer")).toEqual([]);
  });

  it("protects a manager only on the drive they manage", () => {
    const context = planContext("google_drive", driveRules, {
      accounts: [account("d2", { provider: "google_drive" })],
      memberships: [
        membership("d2", MAIN, { level: "organizer" }),
        membership("d2", FINANCE, { level: "writer" }),
      ],
    });
    expect(
      describeOperations(
        planUnknownAccountRemovals(context, context.accounts[0]),
      ),
    ).toEqual(["remove finance"]);
  });

  it("leaves making someone a manager to the board", () => {
    const [operation] = plan("active", "writer", FINANCE);
    expect(operation.requires).toBe("board");
    expect(
      requirementFor(
        { delegations: new Map([[targetKey(MAIN), "topwr"]]) },
        {
          provider: "google_drive",
          kind: "add",
          target: MAIN,
          account: null,
          grantee: null,
          memberId: null,
          level: "organizer",
          previousLevel: null,
          precondition: null,
          reasons: [],
        },
      ),
    ).toBe("board");
  });
});
