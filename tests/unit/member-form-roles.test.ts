import { describe, expect, it } from "vitest";

import { memberFormSchemaFor } from "@/lib/schemas/members";

const base = {
  fullName: "Jan Kowalski",
  status: "active",
  emails: [{ email: "jan@example.com", kind: "login" }],
};

function role(roleDefinitionId: string) {
  return {
    roleDefinitionId,
    sectionId: "",
    boardTermId: "",
    startedAt: "",
    endedAt: "",
  };
}

const scopes = new Map([
  ["member", "section"],
  ["president", "board"],
]);

describe("memberFormSchemaFor", () => {
  it("points at the missing section or board term", () => {
    const result = memberFormSchemaFor(scopes).safeParse({
      ...base,
      roleAssignments: [role("member"), role("president")],
    });
    expect(result.error?.issues.map(({ path }) => path.join("."))).toEqual([
      "roleAssignments.0.sectionId",
      "roleAssignments.1.boardTermId",
    ]);
  });

  it("keeps an older role that never had a section", () => {
    const result = memberFormSchemaFor(
      scopes,
      new Map([["member", 1]]),
    ).safeParse({
      ...base,
      roleAssignments: [role("member")],
    });
    expect(result.success).toBe(true);
  });

  it("points at a role listed twice, unless the member already had it twice", () => {
    const section = { ...role("member"), sectionId: "backend" };
    const input = { ...base, roleAssignments: [section, section] };
    const result = memberFormSchemaFor(scopes).safeParse(input);
    expect(result.error?.issues.map(({ path }) => path.join("."))).toEqual([
      "roleAssignments.1.roleDefinitionId",
    ]);
    const key = JSON.stringify(["member", "", "backend"]);
    expect(
      memberFormSchemaFor(scopes, new Map(), new Set([key])).safeParse(input)
        .success,
    ).toBe(true);
  });

  it("keeps only as many rows without a section as the member had", () => {
    const result = memberFormSchemaFor(
      scopes,
      new Map([["member", 1]]),
    ).safeParse({
      ...base,
      roleAssignments: [
        { ...role("member"), endedAt: "2023-01-01" },
        role("member"),
      ],
    });
    expect(result.error?.issues.map(({ path }) => path.join("."))).toEqual([
      "roleAssignments.1.sectionId",
    ]);
  });
});
