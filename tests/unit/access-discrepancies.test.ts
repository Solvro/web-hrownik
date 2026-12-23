import { describe, expect, it } from "vitest";

import { targetKey } from "@/lib/access/catalog";
import type { DiscrepancyInput } from "@/lib/access/discrepancies";
import { computeDiscrepancies } from "@/lib/access/discrepancies";
import type { MatchableMember } from "@/lib/access/match";
import type { PlanContext } from "@/lib/access/plan";
import type { MatchHint, MemberFacts } from "@/lib/access/types";

import {
  GUILD,
  NOW,
  ORG,
  accessRule,
  account,
  exception,
  githubTeam,
  memberFacts,
  membership,
  planContext,
  statusRule,
} from "../fixtures/access";

const KN_SOLVRO = githubTeam("kn-solvro");
const MOBILE = githubTeam("topwr-mobile");
const rules = [
  statusRule(ORG, ["new", "active", "honorary"]),
  statusRule(KN_SOLVRO, ["active"]),
  accessRule(MOBILE, { subjectType: "team", subjectId: "mobile" }),
];
const members: MatchableMember[] = [
  {
    id: "m1",
    fullName: "Jan Kowalski",
    githubUsername: "jankowalski",
    emails: [],
  },
  { id: "m2", fullName: "Anna Nowak", githubUsername: null, emails: [] },
];

function discrepancies(
  facts: MemberFacts[],
  context: Partial<PlanContext>,
  extra: Partial<DiscrepancyInput> = {},
) {
  return computeDiscrepancies({
    context: planContext("github", rules, context),
    rules,
    facts,
    matchHints: new Map(),
    members,
    includeUnknownAccounts: true,
    ...extra,
  });
}

const gh = (id: string, memberId: string | null = null) =>
  account(id, { provider: "github", memberId });

describe("computeDiscrepancies", () => {
  it.each<{
    name: string;
    facts: MemberFacts[];
    context: Partial<PlanContext>;
    expected: string[];
  }>([
    {
      name: "missing access",
      facts: [memberFacts("m1")],
      context: {
        accounts: [gh("g1", "m1")],
        memberships: [membership("g1", ORG)],
      },
      expected: ["missing_access kn-solvro"],
    },
    {
      name: "extra access",
      facts: [memberFacts("m1", { status: "honorary" })],
      context: {
        accounts: [gh("g1", "m1")],
        memberships: [membership("g1", ORG), membership("g1", KN_SOLVRO)],
      },
      expected: ["extra_access kn-solvro"],
    },
    {
      name: "level mismatch",
      facts: [memberFacts("m1")],
      context: {
        accounts: [gh("g1", "m1")],
        memberships: [
          membership("g1", ORG),
          membership("g1", KN_SOLVRO, { level: "maintainer" }),
        ],
      },
      expected: ["level_mismatch kn-solvro"],
    },
    {
      name: "pending invitation",
      facts: [memberFacts("m1", { status: "new" })],
      context: {
        accounts: [gh("g1", "m1")],
        memberships: [
          membership("g1", ORG, {
            state: "invited",
            expiresAt: new Date(NOW.getTime() + 1000),
          }),
        ],
      },
      expected: ["pending_invite Solvro"],
    },
    {
      name: "failed invitation",
      facts: [memberFacts("m1", { status: "new" })],
      context: {
        accounts: [gh("g1", "m1")],
        memberships: [
          membership("g1", ORG, { state: "invite_failed", detail: "2FA" }),
        ],
      },
      expected: ["invite_failed Solvro"],
    },
    {
      name: "missing identity is reported once per member",
      facts: [memberFacts("m1")],
      context: {},
      expected: ["missing_identity Solvro"],
    },
    {
      name: "a member outside the rules has nothing to report",
      facts: [memberFacts("m1", { status: "inactive" })],
      context: {},
      expected: [],
    },
    {
      name: "unknown accounts on the platform",
      facts: [],
      context: { accounts: [gh("x")], memberships: [membership("x", ORG)] },
      expected: ["unknown_account Solvro"],
    },
    {
      name: "unknown bots are implicitly kept",
      facts: [],
      context: {
        accounts: [account("x", { provider: "github", isBot: true })],
        memberships: [membership("x", ORG)],
      },
      expected: [],
    },
    {
      name: "ignored accounts are not reported",
      facts: [],
      context: {
        accounts: [
          account("x", { provider: "github", disposition: "ignored" }),
        ],
        memberships: [membership("x", ORG)],
      },
      expected: [],
    },
    {
      name: "accounts with a keep exception are not reported",
      facts: [],
      context: {
        accounts: [gh("x")],
        memberships: [membership("x", ORG)],
        exceptions: [exception({ kind: "keep", target: ORG, accountId: "x" })],
      },
      expected: [],
    },
    {
      name: "inventory accounts without any access are not reported",
      facts: [],
      context: { accounts: [gh("x")] },
      expected: [],
    },
  ])("$name", ({ facts, context, expected }) => {
    expect(
      discrepancies(facts, context).map(
        ({ kind, target }) => `${kind} ${target?.id ?? "-"}`,
      ),
    ).toEqual(expected);
  });

  it("groups every operation waiting for the identity", () => {
    const [discrepancy] = discrepancies(
      [
        memberFacts("m1", {
          teams: [
            { id: "mobile", name: "Mobile", projectId: "p", projectName: "P" },
          ],
        }),
      ],
      {},
    );
    expect(discrepancy.kind).toBe("missing_identity");
    expect(discrepancy.operations.map(({ target }) => target.id)).toEqual([
      "Solvro",
      "kn-solvro",
      "topwr-mobile",
    ]);
    expect(discrepancy.details).toEqual({
      expectedTargets: [ORG, KN_SOLVRO, MOBILE],
    });
  });

  it("shows expected reasons and actual state", () => {
    const [discrepancy] = discrepancies([memberFacts("m1")], {
      accounts: [gh("g1", "m1")],
      memberships: [membership("g1", ORG)],
    });
    expect(discrepancy.expected?.reasons.map(({ label }) => label)).toEqual([
      "status: aktywny",
    ]);
    expect(discrepancy.actual).toBeNull();
    expect(discrepancy.operations.map(({ kind }) => kind)).toEqual(["add"]);
  });

  it("marks discrepancies of delegated targets with their project", () => {
    const [discrepancy] = discrepancies(
      [
        memberFacts("m1", {
          teams: [
            { id: "mobile", name: "Mobile", projectId: "p", projectName: "P" },
          ],
        }),
      ],
      {
        accounts: [gh("g1", "m1")],
        memberships: [membership("g1", ORG), membership("g1", KN_SOLVRO)],
        delegations: new Map([[targetKey(MOBILE), "p"]]),
      },
    );
    expect(discrepancy.target).toEqual(MOBILE);
    expect(discrepancy.delegatedProjectId).toBe("p");
  });

  it("proposes members for unknown accounts and suggests removal", () => {
    const hints: MatchHint[] = [
      { field: "githubUsername", value: "JanKowalski", authoritative: true },
    ];
    const [discrepancy] = discrepancies(
      [],
      { accounts: [gh("x")], memberships: [membership("x", ORG)] },
      { matchHints: new Map([["x", hints]]) },
    );
    expect(discrepancy.candidates).toEqual([
      { memberId: "m1", fullName: "Jan Kowalski", field: "githubUsername" },
    ]);
    expect(discrepancy.operations.map(({ kind }) => kind)).toEqual([
      "remove_from_platform",
    ]);
  });

  it("leaves unknown accounts out when asked", () => {
    expect(
      discrepancies(
        [],
        { accounts: [gh("x")], memberships: [membership("x", ORG)] },
        { includeUnknownAccounts: false },
      ),
    ).toEqual([]);
  });

  it("gives stable keys", () => {
    const context = {
      accounts: [gh("g1", "m1")],
      memberships: [membership("g1", ORG)],
    };
    expect(discrepancies([memberFacts("m1")], context)[0].key).toBe(
      discrepancies([memberFacts("m1")], context)[0].key,
    );
  });
});

describe("discord account conflicts", () => {
  it.each([false, true])(
    "reports legacy ignored accounts unless covered by an exception: %s",
    (hasException) => {
      const result = computeDiscrepancies({
        context: planContext("discord", [], {
          accounts: [
            account("legacy", { provider: "discord", disposition: "ignored" }),
          ],
          memberships: [membership("legacy", GUILD)],
          exceptions: hasException
            ? [exception({ kind: "keep", target: GUILD, accountId: "legacy" })]
            : [],
        }),
        rules: [],
        facts: [],
        matchHints: new Map(),
        members: [],
        includeUnknownAccounts: true,
      });
      expect(result.map(({ kind }) => kind)).toEqual(
        hasException ? [] : ["unknown_account"],
      );
    },
  );
});
