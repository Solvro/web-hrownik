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
    const result = memberFormSchemaFor(scopes, new Set(["member"])).safeParse({
      ...base,
      roleAssignments: [role("member")],
    });
    expect(result.success).toBe(true);
  });
});
