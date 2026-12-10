import { describe, expect, it } from "vitest";

import { operationKey } from "@/lib/access/catalog";
import { exceptionExpiry } from "@/lib/access/exceptions";
import type { AccessRuleFormValues } from "@/lib/schemas/access";
import { accessRuleFormSchema } from "@/lib/schemas/access";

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
