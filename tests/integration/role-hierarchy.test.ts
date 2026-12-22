import { and, eq, inArray, isNull } from "drizzle-orm";
import {
  afterAll,
  afterEach,
  assert,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import { createBoardTerm, setActiveBoardTerm } from "@/actions/boards";
import { createMember, deleteMember, updateMember } from "@/actions/members";
import {
  deletePermissionGroup,
  setPermissionGrant,
  updatePermissionGroup,
} from "@/actions/permission-groups";
import { addTeamMember, removeTeamMember } from "@/actions/projects";
import {
  assignRole,
  createRoleDefinition,
  endRoleAssignment,
  previewAssignRole,
  previewEndRoleAssignment,
  updateRoleDefinition,
} from "@/actions/roles";
import { db } from "@/db";
import { boardSettings, boardTerm } from "@/db/schema/boards";
import { member } from "@/db/schema/members";
import { project, team, teamMember } from "@/db/schema/projects";
import {
  permissionGrant,
  permissionGroup,
  roleAssignment,
  roleDefinition,
  roleDefinitionPermissionGroup,
} from "@/db/schema/roles";
import {
  registerAccessProvider,
  unregisterAccessProvider,
} from "@/lib/access/providers/registry";
import { assignmentDecisions } from "@/lib/roles/access";
import {
  getBoardTermAccess,
  getRoleAssignmentAccess,
  getRoleAuthority,
  getRoleSettingsAccess,
} from "@/lib/roles/authority";
import {
  BOARD_TERM_SWITCH_DENIED,
  ROLE_HIERARCHY_DENIED,
} from "@/lib/roles/hierarchy";
import { HIGHER_MEMBER_DENIED } from "@/lib/roles/messages";

import { createFakeProvider } from "../fixtures/fake-access-provider";
import { getAdminMemberId, resetMembersAndSections } from "./helpers";

const actor = vi.hoisted(() => ({ id: "" }));
vi.mock("@/lib/current-member", () => ({
  getCurrentMember: async () => ({ id: await Promise.resolve(actor.id) }),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

const grants = [
  { resource: "roles", action: "write" },
  { resource: "members", action: "write" },
  { resource: "projects", action: "write" },
  { resource: "boards", action: "write" },
];

const draft = (roleDefinitionId: string, sectionId: string) => ({
  roleDefinitionId,
  sectionId,
});

describe("backend role hierarchy", () => {
  const roles: Record<string, { id: string; groupId: string }> = {};
  let sectionId: string;
  let targetId: string;
  let ownAssignmentId: string;

  beforeAll(async () => {
    for (const [name, count] of Object.entries({
      actor: 3,
      equal: 3,
      president: 4,
      lower: 1,
      empty: 0,
    })) {
      const [group] = await db
        .insert(permissionGroup)
        .values({ name: `hierarchy-${name}` })
        .returning();
      const [role] = await db
        .insert(roleDefinition)
        .values({ name: `hierarchy-${name}`, scope: "section" })
        .returning();
      await db
        .insert(roleDefinitionPermissionGroup)
        .values({ roleDefinitionId: role.id, permissionGroupId: group.id });
      if (count > 0) {
        await db
          .insert(permissionGrant)
          .values(
            grants
              .slice(0, count)
              .map((grant) => ({ ...grant, permissionGroupId: group.id })),
          );
      }
      roles[name] = { id: role.id, groupId: group.id };
    }
  });

  beforeEach(async () => {
    unregisterAccessProvider("discord");
    const sections = await resetMembersAndSections();
    sectionId = sections.Backend;
    const [actorMember, target] = await db
      .insert(member)
      .values([
        { fullName: "Przewodniczący", status: "active" },
        { fullName: "Członek", status: "active" },
      ])
      .returning();
    actor.id = actorMember.id;
    targetId = target.id;
    const [assignment] = await db
      .insert(roleAssignment)
      .values({
        memberId: actor.id,
        roleDefinitionId: roles.actor.id,
        sectionId,
        startedAt: new Date("2026-01-01T00:00:00"),
      })
      .returning();
    ownAssignmentId = assignment.id;
  });

  afterAll(async () => {
    unregisterAccessProvider("discord");
    await resetMembersAndSections();
    await db.delete(roleDefinition).where(
      inArray(
        roleDefinition.id,
        Object.values(roles).map((role) => role.id),
      ),
    );
    await db.delete(permissionGroup).where(
      inArray(
        permissionGroup.id,
        Object.values(roles).map((role) => role.groupId),
      ),
    );
  });

  it.each([false, true])(
    "rejects direct preview and commit, including self-promotion (provider=%s)",
    async (configured) => {
      const authority = await getRoleAuthority(actor.id);
      expect(authority.rank).toBe(3);
      expect(authority.isTop).toBe(false);
      expect(authority.heldRoleIds.has(roles.actor.id)).toBe(true);
      expect(authority.heldGroupIds.has(roles.actor.groupId)).toBe(true);
      const hints = await getRoleAssignmentAccess(actor.id);
      const provider = createFakeProvider("discord");
      provider.isConfigured = () => configured;
      registerAccessProvider(provider);
      for (const role of [roles.actor, roles.equal, roles.president]) {
        expect(
          authority.canManageRole(role.id, { targetMemberId: targetId }),
        ).toBe(false);
        expect(hints.assignableRoleIds).not.toContain(role.id);
        for (const memberId of [actor.id, targetId]) {
          await expect(
            previewAssignRole(memberId, draft(role.id, sectionId)),
          ).rejects.toThrow(ROLE_HIERARCHY_DENIED);
          await expect(
            assignRole(memberId, draft(role.id, sectionId)),
          ).rejects.toThrow(ROLE_HIERARCHY_DENIED);
        }
      }
      expect(
        await db.query.roleAssignment.findMany({
          where: eq(roleAssignment.memberId, targetId),
        }),
      ).toHaveLength(0);
    },
  );

  it("rejects ending own highest role and roles of equal or higher rank", async () => {
    const [higher] = await db
      .insert(roleAssignment)
      .values({
        memberId: targetId,
        roleDefinitionId: roles.president.id,
        sectionId,
      })
      .returning();
    // The higher role also puts its holder out of the actor's reach.
    for (const [id, message] of [
      [ownAssignmentId, ROLE_HIERARCHY_DENIED],
      [higher.id, HIGHER_MEMBER_DENIED],
    ]) {
      await expect(previewEndRoleAssignment(id)).rejects.toThrow(message);
      await expect(endRoleAssignment(id)).rejects.toThrow(message);
      const unchanged = await db.query.roleAssignment.findFirst({
        where: eq(roleAssignment.id, id),
      });
      expect(unchanged?.endedAt).toBeNull();
    }
  });

  it("allows assigning and ending strictly lower roles, including zero grants", async () => {
    const authority = await getRoleAuthority(actor.id);
    for (const role of [roles.lower, roles.empty]) {
      expect(
        authority.canManageRole(role.id, { targetMemberId: targetId }),
      ).toBe(true);
      expect(authority.canManageGroup(role.groupId)).toBe(true);
      await assignRole(targetId, draft(role.id, sectionId));
    }
    const assignments = await db.query.roleAssignment.findMany({
      where: eq(roleAssignment.memberId, targetId),
    });
    expect(assignments).toHaveLength(2);
    for (const assignment of assignments) {
      await endRoleAssignment(assignment.id);
    }
  });

  it("blocks member form escalation and rolls back other fields", async () => {
    await expect(
      updateMember(actor.id, {
        fullName: "Changed",
        roleAssignments: [{ roleDefinitionId: roles.president.id, sectionId }],
      }),
    ).rejects.toThrow(ROLE_HIERARCHY_DENIED);
    const unchanged = await db.query.member.findFirst({
      where: eq(member.id, actor.id),
    });
    expect(unchanged?.fullName).toBe("Przewodniczący");
    await expect(
      updateMember(actor.id, { roleAssignments: [] }),
    ).rejects.toThrow(ROLE_HIERARCHY_DENIED);
  });

  it("allows saving a profile with an unchanged highest role", async () => {
    await updateMember(actor.id, {
      bio: "Updated",
      roleAssignments: [
        {
          roleDefinitionId: roles.actor.id,
          sectionId,
          startedAt: "2026-01-01",
        },
      ],
    });
    const saved = await db.query.member.findFirst({
      where: eq(member.id, actor.id),
    });
    expect(saved?.bio).toBe("Updated");
  });

  it("blocks create-member and cascade-delete bypasses", async () => {
    await expect(
      createMember({
        fullName: "Escalation",
        status: "active",
        emails: [{ email: "hierarchy-new@example.com", kind: "login" }],
        roleAssignments: [{ roleDefinitionId: roles.president.id, sectionId }],
      }),
    ).rejects.toThrow(ROLE_HIERARCHY_DENIED);
    expect(
      await db.query.member.findFirst({
        where: eq(member.fullName, "Escalation"),
      }),
    ).toBeUndefined();
    await expect(deleteMember(actor.id)).rejects.toThrow(ROLE_HIERARCHY_DENIED);
    expect(
      await db.query.member.findFirst({ where: eq(member.id, actor.id) }),
    ).toBeDefined();
  });

  it("does not sum permissions across separate actor roles", async () => {
    const [extraGroup] = await db
      .insert(permissionGroup)
      .values({ name: "hierarchy-extra" })
      .returning();
    const [extraRole] = await db
      .insert(roleDefinition)
      .values({ name: "hierarchy-extra", scope: "section" })
      .returning();
    try {
      await db.insert(permissionGrant).values({
        permissionGroupId: extraGroup.id,
        resource: "boards",
        action: "write",
      });
      await db.insert(roleDefinitionPermissionGroup).values({
        roleDefinitionId: extraRole.id,
        permissionGroupId: extraGroup.id,
      });
      await db.insert(roleAssignment).values({
        memberId: actor.id,
        roleDefinitionId: extraRole.id,
        sectionId,
      });
      await expect(
        assignRole(targetId, draft(roles.president.id, sectionId)),
      ).rejects.toThrow(ROLE_HIERARCHY_DENIED);
    } finally {
      await db
        .delete(roleAssignment)
        .where(eq(roleAssignment.roleDefinitionId, extraRole.id));
      await db
        .delete(roleDefinition)
        .where(eq(roleDefinition.id, extraRole.id));
      await db
        .delete(permissionGroup)
        .where(eq(permissionGroup.id, extraGroup.id));
    }
  });

  it("does not count ended roles or inactive board terms as actor authority", async () => {
    const [term] = await db
      .insert(boardTerm)
      .values({ name: "hierarchy-inactive" })
      .returning();
    const [boardRole] = await db
      .insert(roleDefinition)
      .values({ name: "hierarchy-old-president", scope: "board" })
      .returning();
    try {
      await db.insert(roleDefinitionPermissionGroup).values({
        roleDefinitionId: boardRole.id,
        permissionGroupId: roles.president.groupId,
      });
      await db.insert(roleAssignment).values([
        {
          memberId: actor.id,
          roleDefinitionId: roles.president.id,
          sectionId,
          endedAt: new Date(),
        },
        {
          memberId: actor.id,
          roleDefinitionId: boardRole.id,
          boardTermId: term.id,
        },
      ]);
      const authority = await getRoleAuthority(actor.id);
      expect(authority.rank).toBe(3);
      expect(authority.heldRoleIds.has(boardRole.id)).toBe(false);
      expect(authority.heldRoleIds.has(roles.president.id)).toBe(false);
      const settings = await db.query.boardSettings.findFirst();
      expect(settings?.activeBoardTermId).not.toBe(term.id);
      await expect(
        assignRole(targetId, draft(roles.equal.id, sectionId)),
      ).rejects.toThrow(ROLE_HIERARCHY_DENIED);
    } finally {
      await db
        .delete(roleAssignment)
        .where(eq(roleAssignment.roleDefinitionId, boardRole.id));
      await db
        .delete(roleDefinition)
        .where(eq(roleDefinition.id, boardRole.id));
      await db.delete(boardTerm).where(eq(boardTerm.id, term.id));
    }
  });

  it("blocks escalation through role definitions and permission groups", async () => {
    await expect(
      updateRoleDefinition(roles.actor.id, {
        name: "Escalated",
        scope: "section",
        permissionGroupIds: [roles.president.groupId],
      }),
    ).rejects.toThrow(ROLE_HIERARCHY_DENIED);
    await expect(
      createRoleDefinition({
        name: "hierarchy-clone",
        scope: "section",
        permissionGroupIds: [roles.actor.groupId],
      }),
    ).rejects.toThrow(ROLE_HIERARCHY_DENIED);
    for (const enabled of [true, false]) {
      await expect(
        setPermissionGrant({
          permissionGroupId: roles.actor.groupId,
          resource: enabled ? "boards" : "members",
          action: "write",
          enabled,
        }),
      ).rejects.toThrow(ROLE_HIERARCHY_DENIED);
    }
    const unchanged = await db.query.roleDefinition.findFirst({
      where: eq(roleDefinition.id, roles.actor.id),
    });
    expect(unchanged?.name).toBe("hierarchy-actor");
  });

  it("deduplicates overlapping grants across the role's groups", async () => {
    // lower has roles:write already present in actor; linking it doesn't add rank.
    await db.insert(roleDefinitionPermissionGroup).values({
      roleDefinitionId: roles.actor.id,
      permissionGroupId: roles.lower.groupId,
    });
    try {
      const authority = await getRoleAuthority(actor.id);
      const hints = await getRoleSettingsAccess(actor.id);
      expect(authority.rank).toBe(3);
      expect(hints.editableGrantKeys[roles.lower.groupId]).not.toContain(
        "boards:write",
      );
      await expect(
        assignRole(targetId, draft(roles.equal.id, sectionId)),
      ).rejects.toThrow(ROLE_HIERARCHY_DENIED);
      await expect(
        setPermissionGrant({
          permissionGroupId: roles.lower.groupId,
          resource: "boards",
          action: "write",
          enabled: true,
        }),
      ).rejects.toThrow(ROLE_HIERARCHY_DENIED);
    } finally {
      await db
        .delete(roleDefinitionPermissionGroup)
        .where(
          eq(
            roleDefinitionPermissionGroup.permissionGroupId,
            roles.lower.groupId,
          ),
        );
      await db.insert(roleDefinitionPermissionGroup).values({
        roleDefinitionId: roles.lower.id,
        permissionGroupId: roles.lower.groupId,
      });
    }
  });

  it("enforces hierarchy on team roles too", async () => {
    const [proj] = await db
      .insert(project)
      .values({
        name: "Hierarchy",
        slug: "hierarchy-test",
        status: "active",
        visibility: "internal",
      })
      .returning();
    try {
      const [projectTeam] = await db
        .insert(team)
        .values({ projectId: proj.id, name: "Team" })
        .returning();
      await expect(
        addTeamMember(projectTeam.id, actor.id, roles.president.id),
      ).rejects.toThrow(ROLE_HIERARCHY_DENIED);
      const [membership] = await db
        .insert(teamMember)
        .values({
          teamId: projectTeam.id,
          memberId: targetId,
          roleDefinitionId: roles.equal.id,
        })
        .returning();
      await expect(removeTeamMember(membership.id)).rejects.toThrow(
        ROLE_HIERARCHY_DENIED,
      );
    } finally {
      await db.delete(project).where(eq(project.id, proj.id));
    }
  });

  it("ignores ended assignments: history can be edited and alumni deleted", async () => {
    await db.insert(roleAssignment).values({
      memberId: targetId,
      roleDefinitionId: roles.president.id,
      sectionId,
      startedAt: new Date("2024-01-01T00:00:00"),
      endedAt: new Date("2025-01-01T00:00:00"),
    });
    await assignRole(targetId, {
      ...draft(roles.president.id, sectionId),
      startedAt: "2023-01-01",
      endedAt: "2023-06-01",
    });
    // Success ends with a redirect to the member list.
    await expect(deleteMember(targetId)).rejects.toThrow("NEXT_REDIRECT");
    expect(
      await db.query.member.findFirst({ where: eq(member.id, targetId) }),
    ).toBeUndefined();
  });

  it("blocks stacking lower roles with grants the actor lacks", async () => {
    const [group] = await db
      .insert(permissionGroup)
      .values({ name: "hierarchy-foreign" })
      .returning();
    const [foreign] = await db
      .insert(roleDefinition)
      .values({ name: "hierarchy-foreign", scope: "section" })
      .returning();
    try {
      await db.insert(permissionGrant).values({
        permissionGroupId: group.id,
        resource: "boards",
        action: "write",
      });
      await db
        .insert(roleDefinitionPermissionGroup)
        .values({ roleDefinitionId: foreign.id, permissionGroupId: group.id });
      const authority = await getRoleAuthority(actor.id);
      expect(
        authority.canManageRole(foreign.id, { targetMemberId: targetId }),
      ).toBe(false);
      expect(authority.canManageGroup(group.id)).toBe(false);
      for (const memberId of [actor.id, targetId]) {
        await expect(
          assignRole(memberId, draft(foreign.id, sectionId)),
        ).rejects.toThrow(ROLE_HIERARCHY_DENIED);
      }
      await expect(
        createRoleDefinition({
          name: "hierarchy-foreign-clone",
          scope: "section",
          permissionGroupIds: [group.id],
        }),
      ).rejects.toThrow(ROLE_HIERARCHY_DENIED);
    } finally {
      await db.delete(roleDefinition).where(eq(roleDefinition.id, foreign.id));
      await db.delete(permissionGroup).where(eq(permissionGroup.id, group.id));
    }
  });

  it("does not treat a shifted start date as a role change", async () => {
    await updateMember(actor.id, {
      roleAssignments: [
        {
          roleDefinitionId: roles.actor.id,
          sectionId,
          startedAt: "2025-12-31",
        },
      ],
    });
    // Same role and place: the row keeps its ID and only moves its date.
    const own = await db.query.roleAssignment.findFirst({
      where: eq(roleAssignment.id, ownAssignmentId),
    });
    expect(own?.startedAt).toEqual(new Date(2025, 11, 31));
  });

  it("does not count non-team roles held through a team as rank", async () => {
    const [proj] = await db
      .insert(project)
      .values({ name: "Hierarchy", slug: "hierarchy-scope", status: "active" })
      .returning();
    try {
      const [projectTeam] = await db
        .insert(team)
        .values({ projectId: proj.id, name: "Team" })
        .returning();
      await db.insert(teamMember).values({
        teamId: projectTeam.id,
        memberId: actor.id,
        roleDefinitionId: roles.president.id,
      });
      await expect(
        assignRole(targetId, draft(roles.equal.id, sectionId)),
      ).rejects.toThrow(ROLE_HIERARCHY_DENIED);
    } finally {
      await db.delete(project).where(eq(project.id, proj.id));
    }
  });

  it("gives Product Owners only zero-grant team role options", async () => {
    const [proj] = await db
      .insert(project)
      .values({
        name: "Authority owner",
        slug: "authority-owner",
        status: "active",
      })
      .returning();
    try {
      const [projectTeam] = await db
        .insert(team)
        .values({ projectId: proj.id, name: "Authority team" })
        .returning();
      const owner = await db.query.roleDefinition.findFirst({
        where: eq(roleDefinition.name, "Product Owner"),
      });
      const leader = await db.query.roleDefinition.findFirst({
        where: eq(roleDefinition.name, "Tech Lead"),
      });
      const developer = await db.query.roleDefinition.findFirst({
        where: eq(roleDefinition.name, "programista"),
      });
      if (
        owner === undefined ||
        leader === undefined ||
        developer === undefined
      ) {
        throw new Error("Missing seeded project roles");
      }
      await db
        .update(roleAssignment)
        .set({ endedAt: new Date() })
        .where(eq(roleAssignment.id, ownAssignmentId));
      await db.insert(roleAssignment).values({
        memberId: actor.id,
        projectId: proj.id,
        roleDefinitionId: owner.id,
      });
      const authority = await getRoleAuthority(actor.id);
      const hints = await getRoleAssignmentAccess(actor.id);
      expect(authority.rank).toBe(1);
      expect([...authority.grants]).toEqual(["project_team:lead"]);
      expect(
        authority.canManageRole(leader.id, { targetMemberId: targetId }),
      ).toBe(false);
      expect(hints.assignableRoleIds).not.toContain(leader.id);
      expect(hints.assignableRoleIds).toContain(developer.id);
      await expect(
        addTeamMember(projectTeam.id, targetId, leader.id),
      ).rejects.toThrow(ROLE_HIERARCHY_DENIED);
      await addTeamMember(projectTeam.id, targetId, developer.id);
    } finally {
      await db.delete(project).where(eq(project.id, proj.id));
    }
  });

  it("separates group metadata edits from deletion and grant changes", async () => {
    await db.insert(roleDefinitionPermissionGroup).values({
      roleDefinitionId: roles.actor.id,
      permissionGroupId: roles.lower.groupId,
    });
    try {
      const settings = await getRoleSettingsAccess(actor.id);
      expect(settings.groups[roles.lower.groupId]?.update.allowed).toBe(true);
      expect(settings.groups[roles.lower.groupId]?.remove.allowed).toBe(false);
      expect(settings.editableGrantKeys[roles.lower.groupId]).not.toContain(
        "boards:write",
      );
      await updatePermissionGroup(roles.lower.groupId, {
        name: "hierarchy-lower",
        description: "Updated metadata",
      });
      await expect(deletePermissionGroup(roles.lower.groupId)).rejects.toThrow(
        "Nie można usunąć grupy",
      );
    } finally {
      await db
        .delete(roleDefinitionPermissionGroup)
        .where(
          and(
            eq(roleDefinitionPermissionGroup.roleDefinitionId, roles.actor.id),
            eq(
              roleDefinitionPermissionGroup.permissionGroupId,
              roles.lower.groupId,
            ),
          ),
        );
    }
  });

  it("returns operation-specific decisions without leaking unrelated assignments", async () => {
    const [targetRow] = await db
      .insert(roleAssignment)
      .values({
        memberId: targetId,
        roleDefinitionId: roles.president.id,
        sectionId,
      })
      .returning();
    const access = await getRoleAssignmentAccess(actor.id, {
      memberId: actor.id,
    });
    const ownRow = await db.query.roleAssignment.findFirst({
      where: eq(roleAssignment.id, ownAssignmentId),
    });
    assert.isDefined(ownRow);
    const decision = assignmentDecisions(access, ownRow);
    expect(decision.change.allowed).toBe(false);
    expect(decision.end.allowed).toBe(false);
    expect(decision.remove.allowed).toBe(false);
    expect(decision.startDate.allowed).toBe(true);
    expect(assignmentDecisions(access, targetRow).startDate.allowed).toBe(
      false,
    );
    const unscopedAccess = await getRoleAssignmentAccess(actor.id);
    expect(Object.keys(unscopedAccess.decisions)).toHaveLength(0);
    const boardAccess = await getBoardTermAccess(actor.id);
    expect(boardAccess.allowed).toBe(false);
    await db
      .update(roleAssignment)
      .set({ endedAt: new Date() })
      .where(eq(roleAssignment.id, ownAssignmentId));
    const endedRow = await db.query.roleAssignment.findFirst({
      where: eq(roleAssignment.id, ownAssignmentId),
    });
    assert.isDefined(endedRow);
    const history = await getRoleAssignmentAccess(actor.id, {
      memberId: actor.id,
    });
    expect(assignmentDecisions(history, endedRow).remove.allowed).toBe(true);
  });

  describe("top level (board)", () => {
    let adminId: string;
    let activeTermId: string;
    let boardRoles: Record<string, string>;

    beforeEach(async () => {
      adminId = await getAdminMemberId();
      const settings = await db.query.boardSettings.findFirst();
      activeTermId = settings?.activeBoardTermId ?? "";
      const rows = await db.query.roleDefinition.findMany({
        where: eq(roleDefinition.scope, "board"),
      });
      boardRoles = Object.fromEntries(rows.map((row) => [row.name, row.id]));
    });

    afterEach(async () => {
      await db
        .update(boardSettings)
        .set({ activeBoardTermId: activeTermId })
        .where(eq(boardSettings.id, "singleton"));
    });

    it("lets the top level manage equal roles of others but never its own", async () => {
      actor.id = adminId;
      const authority = await getRoleAuthority(adminId);
      expect(authority.isTop).toBe(true);
      expect(authority.rank).toBe(authority.topRank);
      expect(
        authority.canManageRole(boardRoles.wiceprezes, {
          targetMemberId: targetId,
        }),
      ).toBe(true);
      expect(
        authority.canManageRole(boardRoles.prezes, { targetMemberId: adminId }),
      ).toBe(false);
      expect(authority.canManageRole(boardRoles.prezes)).toBe(false);
      const boardAccess = await getBoardTermAccess(adminId);
      expect(boardAccess.allowed).toBe(true);
      const board = { roleDefinitionId: "", boardTermId: activeTermId };
      await assignRole(targetId, {
        ...board,
        roleDefinitionId: boardRoles.wiceprezes,
      });
      const given = await db.query.roleAssignment.findFirst({
        where: eq(roleAssignment.memberId, targetId),
      });
      expect(given?.roleDefinitionId).toBe(boardRoles.wiceprezes);
      await endRoleAssignment(given?.id ?? "");

      await expect(
        assignRole(adminId, {
          ...board,
          roleDefinitionId: boardRoles.sekretarz,
        }),
      ).rejects.toThrow(ROLE_HIERARCHY_DENIED);
      const own = await db.query.roleAssignment.findFirst({
        where: and(
          eq(roleAssignment.memberId, adminId),
          eq(roleAssignment.roleDefinitionId, boardRoles.prezes),
          isNull(roleAssignment.endedAt),
        ),
      });
      expect(own).toBeDefined();
      await expect(endRoleAssignment(own?.id ?? "")).rejects.toThrow(
        ROLE_HIERARCHY_DENIED,
      );
    });

    it("keeps lower levels away from board roles and term switches", async () => {
      await db.insert(roleAssignment).values({
        memberId: actor.id,
        roleDefinitionId: roles.president.id,
        sectionId,
      });
      await expect(
        assignRole(targetId, {
          roleDefinitionId: boardRoles.sekretarz,
          boardTermId: activeTermId,
        }),
      ).rejects.toThrow(ROLE_HIERARCHY_DENIED);
      const [term] = await db
        .insert(boardTerm)
        .values({ name: "hierarchy-next" })
        .returning();
      try {
        await expect(setActiveBoardTerm(term.id)).rejects.toThrow(
          BOARD_TERM_SWITCH_DENIED,
        );
        const settings = await db.query.boardSettings.findFirst();
        expect(settings?.activeBoardTermId).toBe(activeTermId);
      } finally {
        await db.delete(boardTerm).where(eq(boardTerm.id, term.id));
      }
    });

    it("lets lower levels delete alumni of past board terms", async () => {
      const [term] = await db
        .insert(boardTerm)
        .values({ name: "hierarchy-past", endsAt: new Date("2020-01-01") })
        .returning();
      try {
        await db.insert(roleAssignment).values({
          memberId: targetId,
          roleDefinitionId: boardRoles.prezes,
          boardTermId: term.id,
        });
        await expect(deleteMember(targetId)).rejects.toThrow("NEXT_REDIRECT");
        expect(
          await db.query.member.findFirst({ where: eq(member.id, targetId) }),
        ).toBeUndefined();
      } finally {
        await db.delete(boardTerm).where(eq(boardTerm.id, term.id));
      }
    });

    it("allows removing historical board rows without allowing retargeting to the active board", async () => {
      const [term] = await db
        .insert(boardTerm)
        .values({
          name: "hierarchy-retarget-past",
          endsAt: new Date("2020-01-01"),
        })
        .returning();
      try {
        const [row] = await db
          .insert(roleAssignment)
          .values({
            memberId: targetId,
            roleDefinitionId: boardRoles.prezes,
            boardTermId: term.id,
          })
          .returning();
        const access = await getRoleAssignmentAccess(actor.id, {
          memberId: targetId,
        });
        const decisions = assignmentDecisions(access, row);
        expect(decisions.remove.allowed).toBe(true);
        expect(decisions.change.allowed).toBe(true);
        expect(decisions.target.allowed).toBe(false);
        expect(decisions.startDate.allowed).toBe(true);
        expect(decisions.reactivate.allowed).toBe(false);
      } finally {
        await db.delete(boardTerm).where(eq(boardTerm.id, term.id));
      }
    });

    it("keeps upcoming board terms out of reach of lower levels", async () => {
      const [term] = await db
        .insert(boardTerm)
        .values({ name: "hierarchy-upcoming" })
        .returning();
      try {
        const [row] = await db
          .insert(roleAssignment)
          .values({
            memberId: targetId,
            roleDefinitionId: boardRoles.prezes,
            boardTermId: term.id,
          })
          .returning();
        const hints = await getRoleAssignmentAccess(actor.id, {
          memberId: targetId,
        });
        expect(hints.availableTermIds).not.toContain(term.id);
        const decisions = assignmentDecisions(hints, row);
        expect(decisions.change.allowed).toBe(false);
        expect(decisions.startDate.allowed).toBe(false);
        expect(decisions.end.allowed).toBe(false);
        expect(decisions.remove.allowed).toBe(false);
        await expect(endRoleAssignment(row.id)).rejects.toThrow(
          HIGHER_MEMBER_DENIED,
        );
        await expect(deleteMember(targetId)).rejects.toThrow(
          HIGHER_MEMBER_DENIED,
        );
      } finally {
        await db.delete(boardTerm).where(eq(boardTerm.id, term.id));
      }
    });

    it("lets the top level switch the active term", async () => {
      actor.id = adminId;
      await createBoardTerm({ name: "hierarchy-handover" });
      const term = await db.query.boardTerm.findFirst({
        where: eq(boardTerm.name, "hierarchy-handover"),
      });
      try {
        await setActiveBoardTerm(term?.id ?? "");
        const settings = await db.query.boardSettings.findFirst();
        expect(settings?.activeBoardTermId).toBe(term?.id);
      } finally {
        await db
          .update(boardSettings)
          .set({ activeBoardTermId: activeTermId })
          .where(eq(boardSettings.id, "singleton"));
        await db.delete(boardTerm).where(eq(boardTerm.id, term?.id ?? ""));
      }
    });
  });
});
