import { and, eq, inArray, notInArray } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

import {
  commitAccountLink,
  commitBulkAccountLinks,
  linkExternalAccount,
  previewAccountLink,
  unlinkExternalAccount,
} from "@/actions/access";
import {
  commitContributorLink,
  commitLinkRequestApproval,
  rejectLinkRequest,
} from "@/actions/github";
import {
  deleteMember,
  previewDeleteMember,
  updateMember,
} from "@/actions/members";
import { addTeamMember } from "@/actions/projects";
import {
  assignRole,
  endRoleAssignment,
  previewAssignRole,
} from "@/actions/roles";
import { deleteSection, previewDeleteSection } from "@/actions/sections";
import { PATCH as patchMember } from "@/app/api/v1/members/[id]/route";
import { PATCH as patchAssignment } from "@/app/api/v1/role-assignments/[id]/route";
import { POST as postAssignment } from "@/app/api/v1/role-assignments/route";
import { db } from "@/db";
import { accessLinkRequest, externalAccount } from "@/db/schema/access";
import { apiKey } from "@/db/schema/api-keys";
import { boardTerm } from "@/db/schema/boards";
import { member } from "@/db/schema/members";
import { project, team, teamMember } from "@/db/schema/projects";
import {
  permissionGrant,
  permissionGroup,
  roleAssignment,
  roleDefinition,
  roleDefinitionPermissionGroup,
} from "@/db/schema/roles";
import { section } from "@/db/schema/sections";
import { selfLinkGithubAccount } from "@/lib/access/github-self-link";
import { getMemberChangeAccess } from "@/lib/roles/authority";
import {
  ACCOUNT_LINK_DENIED,
  HIGHER_MEMBER_DENIED,
  HIGHER_SECTION_MEMBER_DENIED,
  ROLE_HIERARCHY_DENIED,
} from "@/lib/roles/messages";

import { createTestMember, resetAccessTables } from "./access-helpers";
import { apiRequest, createTestApiKey, routeContext } from "./api-helpers";
import {
  createProjectLeader,
  getAdminMemberId,
  resetMembersAndSections,
} from "./helpers";

const PREFIX = "Test: ochrona";
const GROUPS = [
  `${PREFIX} zarządzanie`,
  `${PREFIX} starsi`,
  `${PREFIX} projekty`,
  `${PREFIX} sekcje`,
];
const MANAGER_ROLE = `${PREFIX} opiekun`;
const SENIOR_ROLE = `${PREFIX} starszy`;
const SIDE_ROLE = `${PREFIX} projektowy`;
const OWNER_ROLE = `${PREFIX} opieka nad projektem`;
const UPCOMING_TERM = `${PREFIX} kadencja`;
const PROJECT_SLUG = "test-ochrona";

const session = vi.hoisted(() => ({ memberId: "" }));
vi.mock("@/lib/current-member", () => ({
  getCurrentMember: vi.fn(() => ({ id: session.memberId })),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("@/lib/access/providers/registry", () => ({
  listAccessProviders: () => [],
  getAccessProvider: vi.fn(),
}));
vi.mock("@/lib/integrations/github-org", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/integrations/github-org")>()),
  getGithubUserDetails: vi.fn((login: string) => ({
    id: 4242,
    login,
    name: null,
    avatarUrl: "",
    type: "User",
    createdAt: new Date(),
  })),
}));

let sections: Record<string, string>;
let adminId: string;
let managerId: string;
let peerId: string;
let seniorId: string;
let janId: string;
let sideRoleId: string;
let managerSecret: string;

/** Other files share the database, so nothing of ours may stay behind. */
async function removeFixtures() {
  await db.delete(project).where(eq(project.slug, PROJECT_SLUG));
  await db
    .delete(roleDefinition)
    .where(
      inArray(roleDefinition.name, [
        MANAGER_ROLE,
        SENIOR_ROLE,
        SIDE_ROLE,
        OWNER_ROLE,
      ]),
    );
  await db.delete(permissionGroup).where(inArray(permissionGroup.name, GROUPS));
  await db.delete(boardTerm).where(eq(boardTerm.name, UPCOMING_TERM));
}

async function createRole(
  name: string,
  group: string,
  grants: string[],
): Promise<string> {
  const [createdGroup] = await db
    .insert(permissionGroup)
    .values({ name: group })
    .returning();
  await db.insert(permissionGrant).values(
    grants.map((grant) => {
      const [resource, action] = grant.split(":");
      return { permissionGroupId: createdGroup.id, resource, action };
    }),
  );
  const [role] = await db
    .insert(roleDefinition)
    .values({ scope: "section", name })
    .returning();
  await db.insert(roleDefinitionPermissionGroup).values({
    roleDefinitionId: role.id,
    permissionGroupId: createdGroup.id,
  });
  return role.id;
}

async function give(memberId: string, roleDefinitionId: string) {
  const [row] = await db
    .insert(roleAssignment)
    .values({ memberId, roleDefinitionId, sectionId: sections.Backend })
    .returning();
  return row.id;
}

/** Two people of equal rank, one above them and one without any role. */
async function reset() {
  await db.delete(apiKey);
  await resetAccessTables();
  sections = await resetMembersAndSections(["Backend"]);
  await removeFixtures();
  adminId = await getAdminMemberId();
  managerId = await createTestMember("Opiekun", "active");
  peerId = await createTestMember("Drugi Opiekun", "active");
  seniorId = await createTestMember("Starsza Osoba", "active");
  janId = await createTestMember("Jan Kowalski", "active");

  const managerRoleId = await createRole(MANAGER_ROLE, GROUPS[0], [
    "members:write",
    "roles:write",
    "integrations:write",
  ]);
  const seniorRoleId = await createRole(SENIOR_ROLE, GROUPS[1], [
    "members:write",
    "roles:write",
    "integrations:write",
    "boards:write",
  ]);
  // Rank 1, with a grant the manager doesn't hold.
  sideRoleId = await createRole(SIDE_ROLE, GROUPS[2], ["projects:write"]);
  await give(managerId, managerRoleId);
  await give(peerId, managerRoleId);
  await give(seniorId, seniorRoleId);
  session.memberId = managerId;
  managerSecret = await createTestApiKey(managerId, "write");
}

async function editByKey(id: string, body: object) {
  return patchMember(
    apiRequest(`/members/${id}`, {
      method: "PATCH",
      secret: managerSecret,
      body,
    }),
    routeContext(id),
  );
}

const draft = (roleDefinitionId: string) => ({
  roleDefinitionId,
  sectionId: sections.Backend,
  startedAt: "",
  endedAt: "",
});

async function addAccount(externalId: string, memberId: string | null = null) {
  const [account] = await db
    .insert(externalAccount)
    .values({
      provider: "discord",
      externalId,
      handle: `konto-${externalId}`,
      memberId,
      disposition: memberId === null ? "unmatched" : "linked",
    })
    .returning();
  return account.id;
}

const linkedMemberOf = async (accountId: string) => {
  const account = await db.query.externalAccount.findFirst({
    where: eq(externalAccount.id, accountId),
  });
  return account?.memberId ?? null;
};

const bioOf = async (id: string) => {
  const row = await db.query.member.findFirst({ where: eq(member.id, id) });
  return row?.bio;
};

// eslint-disable-next-line vitest/require-top-level-describe -- once per file
afterAll(async () => {
  await db.delete(apiKey);
  await resetAccessTables();
  await resetMembersAndSections();
  await removeFixtures();
});

describe("a person with higher permissions", () => {
  beforeEach(reset);

  it("can't be edited in the app or through the API", async () => {
    await expect(updateMember(seniorId, { bio: "Opis" })).rejects.toThrow(
      HIGHER_MEMBER_DENIED,
    );
    const response = await editByKey(seniorId, { bio: "Opis" });
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({
      error: HIGHER_MEMBER_DENIED,
    });
    expect(await bioOf(seniorId)).toBeNull();
    await expect(
      getMemberChangeAccess(managerId, seniorId),
    ).resolves.toMatchObject({
      allowed: false,
      reason: HIGHER_MEMBER_DENIED,
    });
  });

  it("gets the general refusal before a refusal about one field", async () => {
    await addAccount("111", seniorId);
    await db
      .update(externalAccount)
      .set({ provider: "github" })
      .where(eq(externalAccount.externalId, "111"));
    await expect(
      updateMember(seniorId, { githubUsername: "intruz" }),
    ).rejects.toThrow(HIGHER_MEMBER_DENIED);
  });

  it("can't be deleted", async () => {
    await expect(previewDeleteMember(seniorId)).rejects.toThrow(
      HIGHER_MEMBER_DENIED,
    );
    await expect(deleteMember(seniorId)).rejects.toThrow(HIGHER_MEMBER_DENIED);
    await expect(bioOf(seniorId)).resolves.toBeNull();
  });

  it("keeps their board and section roles", async () => {
    // A role far below the actor's: only who it belongs to protects it.
    const sectionRole = await db.query.roleDefinition.findFirst({
      where: eq(roleDefinition.name, "członek"),
    });
    const roleId = sectionRole?.id ?? "";
    const assignmentId = await give(seniorId, roleId);
    await expect(endRoleAssignment(assignmentId)).rejects.toThrow(
      HIGHER_MEMBER_DENIED,
    );
    await expect(previewAssignRole(seniorId, draft(roleId))).rejects.toThrow(
      HIGHER_MEMBER_DENIED,
    );
    await expect(assignRole(seniorId, draft(roleId))).rejects.toThrow(
      HIGHER_MEMBER_DENIED,
    );
    const assigned = await postAssignment(
      apiRequest("/role-assignments", {
        method: "POST",
        secret: managerSecret,
        body: {
          memberId: seniorId,
          roleDefinitionId: roleId,
          sectionId: sections.Backend,
        },
      }),
    );
    expect(assigned.status).toBe(403);
    const moved = await patchAssignment(
      apiRequest(`/role-assignments/${assignmentId}`, {
        method: "PATCH",
        secret: managerSecret,
        body: { startedAt: "2024-01-01" },
      }),
      routeContext(assignmentId),
    );
    expect(moved.status).toBe(403);
    expect(await moved.json()).toMatchObject({ error: HIGHER_MEMBER_DENIED });
  });

  it("doesn't get accounts linked or unlinked", async () => {
    const free = await addAccount("201");
    const theirs = await addAccount("202", seniorId);
    await expect(linkExternalAccount(free, seniorId)).rejects.toThrow(
      HIGHER_MEMBER_DENIED,
    );
    await expect(
      previewAccountLink({ accountId: free }, seniorId),
    ).rejects.toThrow(HIGHER_MEMBER_DENIED);
    await expect(
      commitAccountLink({ accountId: free }, seniorId, {}),
    ).rejects.toThrow(HIGHER_MEMBER_DENIED);
    await expect(
      commitBulkAccountLinks(
        "discord",
        {
          links: [{ accountId: free, memberId: seniorId }],
        },
        {},
      ),
    ).rejects.toThrow(HIGHER_MEMBER_DENIED);
    await expect(unlinkExternalAccount(theirs)).rejects.toThrow(
      HIGHER_MEMBER_DENIED,
    );
    await expect(commitContributorLink("intruz", seniorId, {})).rejects.toThrow(
      HIGHER_MEMBER_DENIED,
    );
    const [request] = await db
      .insert(accessLinkRequest)
      .values({
        memberId: seniorId,
        provider: "github",
        externalId: "4343",
        handle: "nowe-konto",
      })
      .returning();
    await expect(commitLinkRequestApproval(request.id, {})).rejects.toThrow(
      HIGHER_MEMBER_DENIED,
    );
    await expect(rejectLinkRequest(request.id)).rejects.toThrow(
      HIGHER_MEMBER_DENIED,
    );
    await expect(
      db.query.accessLinkRequest.findFirst({
        where: eq(accessLinkRequest.id, request.id),
      }),
    ).resolves.toMatchObject({ status: "pending" });
    expect(await linkedMemberOf(free)).toBeNull();
    expect(await linkedMemberOf(theirs)).toBe(seniorId);
  });

  it("counts a role held only in an upcoming board term", async () => {
    const [term] = await db
      .insert(boardTerm)
      .values({ name: UPCOMING_TERM, startsAt: new Date(2090, 0, 1) })
      .returning();
    const president = await db.query.roleDefinition.findFirst({
      where: eq(roleDefinition.name, "prezes"),
    });
    await db.insert(roleAssignment).values({
      memberId: janId,
      roleDefinitionId: president?.id ?? "",
      boardTermId: term.id,
      startedAt: new Date(2090, 0, 1),
    });
    await expect(updateMember(janId, { bio: "Opis" })).rejects.toThrow(
      HIGHER_MEMBER_DENIED,
    );
  });

  it("keeps their section from being deleted", async () => {
    const sectionRole = await db.query.roleDefinition.findFirst({
      where: eq(roleDefinition.name, "członek"),
    });
    const [other] = await db
      .insert(section)
      .values({ name: `${PREFIX} sekcja` })
      .returning();
    const [held] = await db
      .insert(roleAssignment)
      .values({
        memberId: adminId,
        roleDefinitionId: sectionRole?.id ?? "",
        sectionId: other.id,
      })
      .returning();
    const [group] = await db
      .insert(permissionGroup)
      .values({ name: GROUPS[3] })
      .returning();
    await db.insert(permissionGrant).values({
      permissionGroupId: group.id,
      resource: "sections",
      action: "write",
    });
    const managerRole = await db.query.roleDefinition.findFirst({
      where: eq(roleDefinition.name, MANAGER_ROLE),
    });
    await db.insert(roleDefinitionPermissionGroup).values({
      roleDefinitionId: managerRole?.id ?? "",
      permissionGroupId: group.id,
    });

    await expect(previewDeleteSection(other.id)).rejects.toThrow(
      HIGHER_SECTION_MEMBER_DENIED,
    );
    await expect(deleteSection(other.id)).rejects.toThrow(
      HIGHER_SECTION_MEMBER_DENIED,
    );
    // An ended role is history and doesn't hold the section.
    await db
      .update(roleAssignment)
      .set({ endedAt: new Date() })
      .where(eq(roleAssignment.id, held.id));
    await deleteSection(other.id);
    await expect(
      db.query.section.findFirst({ where: eq(section.id, other.id) }),
    ).resolves.toBeUndefined();
  });

  it("can be given and lose a project role from the project's leader", async () => {
    const [created] = await db
      .insert(project)
      .values({ name: "Test: ochrona", slug: PROJECT_SLUG })
      .returning();
    const [ownerRole] = await db
      .insert(roleDefinition)
      .values({ scope: "project", name: OWNER_ROLE })
      .returning();
    session.memberId = await createProjectLeader(created.id);
    await assignRole(adminId, {
      roleDefinitionId: ownerRole.id,
      projectId: created.id,
      startedAt: "",
      endedAt: "",
    });
    const assignment = await db.query.roleAssignment.findFirst({
      where: eq(roleAssignment.roleDefinitionId, ownerRole.id),
    });
    await endRoleAssignment(assignment?.id ?? "");
    await expect(
      db.query.roleAssignment.findFirst({
        where: eq(roleAssignment.roleDefinitionId, ownerRole.id),
      }),
    ).resolves.toMatchObject({ endedAt: expect.any(Date) as Date });
    await db
      .delete(roleAssignment)
      .where(eq(roleAssignment.roleDefinitionId, ownerRole.id));
  });

  it("can still be added to a team by the project's leader", async () => {
    const [created] = await db
      .insert(project)
      .values({ name: "Test: ochrona", slug: PROJECT_SLUG })
      .returning();
    const [createdTeam] = await db
      .insert(team)
      .values({ projectId: created.id, name: "Zespół" })
      .returning();
    const teamRole = await db.query.roleDefinition.findFirst({
      // A team role without grants: the leader may hand it to anyone.
      where: and(
        eq(roleDefinition.scope, "project_team"),
        notInArray(
          roleDefinition.id,
          db
            .select({ id: roleDefinitionPermissionGroup.roleDefinitionId })
            .from(roleDefinitionPermissionGroup),
        ),
      ),
    });
    session.memberId = await createProjectLeader(created.id);
    await expect(
      getMemberChangeAccess(session.memberId, adminId),
    ).resolves.toMatchObject({ allowed: false });
    await addTeamMember(createdTeam.id, adminId, teamRole?.id ?? "");
    await expect(
      db.query.teamMember.findFirst({
        where: eq(teamMember.teamId, createdTeam.id),
      }),
    ).resolves.toMatchObject({ memberId: adminId });
  });
});

describe("people of equal or lower rank and one's own profile", () => {
  beforeEach(reset);

  it("lets equals edit and unlink each other", async () => {
    await updateMember(peerId, { bio: "Opis" });
    expect(await bioOf(peerId)).toBe("Opis");
    const response = await editByKey(peerId, { bio: "Z API" });
    expect(response.status).toBe(200);
    const account = await addAccount("301", peerId);
    await unlinkExternalAccount(account);
    expect(await linkedMemberOf(account)).toBeNull();
    // Deleting takes their role away too, which the role hierarchy (not the
    // protection of higher people) refuses between equals.
    await expect(deleteMember(peerId)).rejects.toThrow(ROLE_HIERARCHY_DENIED);
    await deleteMember(janId);
    await expect(bioOf(janId)).resolves.toBeUndefined();
  });

  it("lets the top level edit each other", async () => {
    const president = await db.query.roleAssignment.findFirst({
      where: eq(roleAssignment.memberId, adminId),
    });
    await db.insert(roleAssignment).values({
      memberId: janId,
      roleDefinitionId: president?.roleDefinitionId ?? "",
      boardTermId: president?.boardTermId,
    });
    session.memberId = adminId;
    await updateMember(janId, {
      emails: [{ email: "jan@example.com", kind: "login" }],
    });
    await expect(getMemberChangeAccess(janId, adminId)).resolves.toMatchObject({
      allowed: true,
    });
  });

  it("keeps one's own profile and accounts editable in the app", async () => {
    await updateMember(managerId, {
      bio: "Mój opis",
      studentIndex: "123456",
      emails: [{ email: "opiekun@example.com", kind: "login" }],
    });
    expect(await bioOf(managerId)).toBe("Mój opis");
    const account = await addAccount("401");
    await linkExternalAccount(account, managerId);
    expect(await linkedMemberOf(account)).toBe(managerId);
    const response = await editByKey(managerId, { studentIndex: "654321" });
    expect(response.status).toBe(403);
  });

  it("guards another person's sign-in data in the app like in the API", async () => {
    await give(janId, sideRoleId);
    for (const values of [
      { emails: [{ email: "intruz@example.com", kind: "login" as const }] },
      { studentIndex: "999999" },
      { githubUsername: "intruz" },
      { discordHandleHint: "intruz" },
    ]) {
      await expect(updateMember(janId, values)).rejects.toThrow(
        "może zmienić tylko ktoś",
      );
    }
    // Everything else about them is still open to a higher rank.
    await updateMember(janId, { bio: "Opis" });
    expect(await bioOf(janId)).toBe("Opis");
  });
});

/** Every way of choosing the account a member gets. */
const linkAttempts = (accountId: string, memberId: string) => [
  async () => linkExternalAccount(accountId, memberId),
  async () => commitAccountLink({ accountId }, memberId, {}),
  async () =>
    commitBulkAccountLinks("discord", { links: [{ accountId, memberId }] }, {}),
  async () => commitContributorLink("nowe-konto", memberId, {}),
];

/** Picking someone's account hands it all their access. */
describe("linking an account to another person", () => {
  beforeEach(reset);

  it("is refused without every one of their roles to hand out", async () => {
    // Lower rank, but with a grant the manager doesn't hold.
    await give(janId, sideRoleId);
    const account = await addAccount("501");
    for (const target of [janId, peerId]) {
      for (const attempt of linkAttempts(account, target)) {
        await expect(attempt()).rejects.toThrow(ACCOUNT_LINK_DENIED);
      }
    }
    expect(await linkedMemberOf(account)).toBeNull();
  });

  it("is allowed to whoever could hand those roles out", async () => {
    const sectionRole = await db.query.roleDefinition.findFirst({
      where: eq(roleDefinition.name, "członek"),
    });
    await give(janId, sectionRole?.id ?? "");
    const account = await addAccount("601");
    await linkExternalAccount(account, janId);
    expect(await linkedMemberOf(account)).toBe(janId);
    await commitContributorLink("nowe-konto", janId, {});
    await expect(
      db.query.member.findFirst({ where: eq(member.id, janId) }),
    ).resolves.toMatchObject({ githubUsername: "nowe-konto" });
  });

  it("leaves linking one's own account to anyone", async () => {
    await give(janId, sideRoleId);
    await expect(
      selfLinkGithubAccount(janId, {
        externalId: "701",
        handle: "jan-konto",
        displayName: null,
        avatarUrl: "",
      }),
    ).resolves.toBe("linked");
  });
});
