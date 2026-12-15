import { describe, expect, it } from "vitest";

import {
  allowedRoleIds,
  assignmentDecisions,
  assignmentKey,
} from "@/lib/roles/access";
import type { RoleAssignmentAccess } from "@/lib/roles/access";

const access: RoleAssignmentAccess = {
  actorId: "actor",
  assignableRoleIds: ["lower", "equal"],
  selfAssignableRoleIds: ["lower"],
  availableTermIds: [],
  decisions: {},
};

describe("serialized operation decisions", () => {
  it("selects the recipient's precomputed option list", () => {
    expect(allowedRoleIds(access, "actor")).toEqual(["lower"]);
    expect(allowedRoleIds(access, "other")).toEqual(["lower", "equal"]);
  });

  it("matches serialized history rows without treating start dates as identity", () => {
    const row = {
      memberId: "actor",
      roleDefinitionId: "lower",
      boardTermId: "term",
    };
    expect(assignmentKey({ ...row, endedAt: new Date("2026-01-01") })).toBe(
      assignmentKey({ ...row, endedAt: "2026-01-01" }),
    );
    expect(assignmentKey({ ...row, endedAt: null })).toBe(
      assignmentKey({ ...row, endedAt: "" }),
    );
    expect(assignmentKey({ ...row, endedAt: null })).not.toBe(
      assignmentKey({ ...row, endedAt: "2026-01-01" }),
    );
  });

  it("fails closed for missing existing decisions while allowing new drafts", () => {
    const missing = assignmentDecisions(access, {
      memberId: "actor",
      roleDefinitionId: "equal",
    });
    expect(Object.values(missing).every((decision) => !decision.allowed)).toBe(
      true,
    );
    const draft = assignmentDecisions(access, {
      memberId: "actor",
      roleDefinitionId: "",
    });
    expect(Object.values(draft).every((decision) => decision.allowed)).toBe(
      true,
    );
  });
});
