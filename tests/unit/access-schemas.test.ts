import { describe, expect, it } from "vitest";

import { operationKey, targetProblem } from "@/lib/access/catalog";
import { exceptionExpiry } from "@/lib/access/exceptions";
import type { AccessRuleFormValues } from "@/lib/schemas/access";
import {
  accessRuleFormSchema,
  newExternalAccountSchema,
} from "@/lib/schemas/access";

const rule = (
  overrides: Partial<AccessRuleFormValues>,
): AccessRuleFormValues => ({
  provider: "github",
  subjectType: "team",
  subjectId: "team-1",
  statuses: [],
  targetKind: "github_repo",
  targetId: "repo",
  targetLabel: "repo",
  accessLevel: "push",
  ...overrides,
});

describe("newExternalAccountSchema ids", () => {
  it.each([
    ["discord", "123456789012345678", true],
    ["discord", "jan.kowalski", false],
    ["discord", "12345", false],
    ["github", "583231", true],
    ["github", "octocat", false],
    ["github", "1234567890123456789012345", false],
    ["google_drive", "jan@student.pwr.edu.pl", true],
  ] as const)("%s %j → %s", (provider, externalId, valid) => {
    const account = { provider, externalId, handle: null, displayName: null };
    expect(newExternalAccountSchema.safeParse(account).success).toBe(valid);
  });
});

describe("accessRuleFormSchema levels", () => {
  it.each([
    ["push", true],
    ["maintain", true],
    // Observable on GitHub, but never granted by HRownik.
    ["admin", false],
    ["", false],
  ])("repository level %j → %s", (accessLevel, valid) => {
    expect(accessRuleFormSchema.safeParse(rule({ accessLevel })).success).toBe(
      valid,
    );
  });
});

describe("targetProblem", () => {
  it.each([
    ["discord_role", true, true, "deleted"],
    ["github_team", true, true, "deleted"],
    ["discord_role", false, false, "not_manageable"],
    ["discord_role", false, true, null],
    ["github_team", false, false, null],
  ] as const)(
    "%s deleted=%s manageable=%s → %s",
    (kind, deleted, manageable, problem) => {
      expect(targetProblem({ kind, deleted, manageable })).toBe(problem);
    },
  );
});

describe("exceptionExpiry", () => {
  it.each([
    // Winter: UTC+1, summer: UTC+2.
    ["2026-01-15", "2026-01-15T22:59:59.999Z"],
    ["2026-07-15", "2026-07-15T21:59:59.999Z"],
  ])("%s ends at the end of the day in Poland", (date, expected) => {
    expect(exceptionExpiry(date).toISOString()).toBe(expected);
  });
});

describe("operationKey", () => {
  const base = {
    kind: "set_level" as const,
    target: {
      provider: "github" as const,
      kind: "github_team" as const,
      id: "t",
    },
    accountId: "a",
    memberId: "m",
    grantee: null,
  };

  it("tells levels apart", () => {
    expect(operationKey({ ...base, level: "member" })).not.toBe(
      operationKey({ ...base, level: "maintainer" }),
    );
  });
});
