import { describe, expect, it } from "vitest";

import { boardTermFormSchema } from "@/lib/schemas/boards";
import { optionalFormDateSchema } from "@/lib/schemas/dates";
import {
  columnMappingFormSchema,
  toColumnMappingFormValues,
} from "@/lib/schemas/member-import";
import {
  addTeamMemberSchema,
  assignProjectMemberToTeamFormSchema,
  assignProjectMemberToTeamSchema,
  projectFormSchema,
  teamMemberDetailsSchema,
} from "@/lib/schemas/projects";
import { roleAssignmentDraftSchema } from "@/lib/schemas/roles";

function issuePaths(result: {
  success: boolean;
  error?: { issues: { path: PropertyKey[] }[] };
}) {
  return result.error?.issues.map(({ path }) => path.join("."));
}

describe("shared date validation", () => {
  it("accepts blank/optional and leap day dates, rejects impossible and malformed dates", () => {
    for (const date of [undefined, "", " 2024-02-29 "]) {
      expect(optionalFormDateSchema.safeParse(date).success).toBe(true);
    }
    for (const date of ["2025-02-29", "2026-04-31", "tomorrow"]) {
      expect(optionalFormDateSchema.safeParse(date).success).toBe(false);
    }
  });

  it("puts board chronology failures on the end date", () => {
    expect(
      issuePaths(
        boardTermFormSchema.safeParse({
          name: "Zarząd",
          startsAt: "2026-12-01",
          endsAt: "2026-01-01",
        }),
      ),
    ).toEqual(["endsAt"]);
  });

  it("validates role dates and allows unselected scope fields", () => {
    const role = {
      roleDefinitionId: "role",
      sectionId: "",
      projectId: "",
      startedAt: "2026-12-01",
      endedAt: "2026-01-01",
    };
    expect(issuePaths(roleAssignmentDraftSchema.safeParse(role))).toEqual([
      "endedAt",
    ]);
    expect(
      roleAssignmentDraftSchema.safeParse({ ...role, endedAt: "" }).success,
    ).toBe(true);
    expect(
      issuePaths(
        roleAssignmentDraftSchema.safeParse({
          ...role,
          startedAt: "wrong",
          endedAt: "",
        }),
      ),
    ).toEqual(["startedAt"]);
  });

  it("attaches nested project-role errors to the editable date", () => {
    const project = {
      name: "Projekt",
      slug: "projekt",
      status: "active",
      visibility: "internal",
      leaderboardLimit: 5,
      leaderboardIncludeExternal: true,
      leaderboardIncludeBots: false,
      repositoryIds: [],
      projectRoles: [
        {
          memberId: "member",
          roleDefinitionId: "role",
          startedAt: "2026-12-01",
          endedAt: "2026-01-01",
        },
      ],
    };
    expect(issuePaths(projectFormSchema.safeParse(project))).toEqual([
      "projectRoles.0.endedAt",
    ]);
  });
});

describe("team assignment validation shared by client and server", () => {
  it("requires a name only when creating a team", () => {
    const assignment = {
      teamId: "new",
      newTeamName: "   ",
      roleDefinitionId: "role",
    };
    expect(
      issuePaths(assignProjectMemberToTeamFormSchema.safeParse(assignment)),
    ).toEqual(["newTeamName"]);
    expect(
      issuePaths(
        assignProjectMemberToTeamSchema.safeParse({
          ...assignment,
          projectId: "project",
          memberId: "member",
        }),
      ),
    ).toEqual(["newTeamName"]);
    expect(
      assignProjectMemberToTeamFormSchema.safeParse({
        ...assignment,
        teamId: "existing",
      }).success,
    ).toBe(true);
    expect(
      assignProjectMemberToTeamFormSchema.safeParse({
        ...assignment,
        newTeamName: "Frontend",
      }).success,
    ).toBe(true);
  });
});

describe("team member forms", () => {
  it("requires both selections when adding a member", () => {
    expect(
      issuePaths(
        addTeamMemberSchema.safeParse({ memberId: "", roleDefinitionId: "" }),
      ),
    ).toEqual(["memberId", "roleDefinitionId"]);
  });

  it("requires a valid joined date and orders the optional end date", () => {
    const valid = {
      roleDefinitionId: "role",
      joinedAt: "2026-01-15",
      leftAt: "2026-01-20",
    };
    expect(teamMemberDetailsSchema.safeParse(valid).success).toBe(true);
    expect(
      issuePaths(
        teamMemberDetailsSchema.safeParse({
          ...valid,
          joinedAt: "2026-02-01",
          leftAt: "2026-01-20",
        }),
      ),
    ).toEqual(["leftAt"]);
    expect(
      issuePaths(
        teamMemberDetailsSchema.safeParse({ ...valid, joinedAt: "tomorrow" }),
      ),
    ).toContain("joinedAt");
  });
});

describe("import column selections", () => {
  it("rejects malformed or negative column positions before mapping values", () => {
    const values = {
      ...toColumnMappingFormValues({}),
      fullName: "0",
      email: "1",
    };
    expect(columnMappingFormSchema.safeParse(values).success).toBe(true);
    for (const invalid of [
      "text",
      "-1",
      "1.5",
      "Infinity",
      "9007199254740992",
    ]) {
      expect(
        issuePaths(
          columnMappingFormSchema.safeParse({
            ...values,
            studentIndex: invalid,
          }),
        ),
      ).toContain("studentIndex");
    }
  });
});
