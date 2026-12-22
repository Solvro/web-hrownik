import { and, eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

import { updateBoardTerm } from "@/actions/boards";
import { updateMember } from "@/actions/members";
import { endRoleAssignment } from "@/actions/roles";
import {
  GET as getMember,
  PATCH as patchMember,
} from "@/app/api/v1/members/[id]/route";
import { PATCH as patchAssignment } from "@/app/api/v1/role-assignments/[id]/route";
import { POST as postAssignment } from "@/app/api/v1/role-assignments/route";
import { db } from "@/db";
import { apiKey } from "@/db/schema/api-keys";
import { boardTerm } from "@/db/schema/boards";
import { member, memberEmail } from "@/db/schema/members";
import {
  permissionGrant,
  permissionGroup,
  roleAssignment,
  roleDefinition,
  roleDefinitionPermissionGroup,
} from "@/db/schema/roles";
import { today } from "@/lib/api/commands/dates";
import { toFormDate } from "@/lib/form-dates";
import {
  isMemberFormRole,
  roleRowsVersion,
} from "@/lib/roles/assignment-version";
import {
  HIGHER_MEMBER_DENIED,
  STALE_FORM_MESSAGE,
  STALE_ROLES_MESSAGE,
  UPCOMING_TERM_DATES_DENIED,
  UPCOMING_TERM_DENIED,
} from "@/lib/roles/messages";

import { createTestMember, resetAccessTables } from "./access-helpers";
import { apiRequest, createTestApiKey, routeContext } from "./api-helpers";
import { getAdminMemberId, resetMembersAndSections } from "./helpers";

const GROUP = "Test: zarządzanie osobami";
const MANAGER_ROLE = "Test: opiekun";
const HELPER_ROLE = "Test: pomocnik";
const UPCOMING_TERM = "Test: następna kadencja";
const NEXT_YEAR = `${String(new Date().getFullYear() + 1)}-03-01`;

const session = vi.hoisted(() => ({ memberId: "" }));
vi.mock("@/lib/current-member", () => ({
  getCurrentMember: vi.fn(() => ({ id: session.memberId })),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

let sections: Record<string, string>;
let adminId: string;
let adminSecret: string;
let managerSecret: string;
let janId: string;
let managerId: string;
let upcomingTermId: string;
let activeTermId: string;
let helperRoleId: string;

async function activeTermName() {
  const term = await db.query.boardTerm.findFirst({
    where: eq(boardTerm.id, activeTermId),
  });
  return term?.name;
}

/** Other files share the database, so nothing of ours may stay behind. */
async function removeFixtures() {
  for (const name of [MANAGER_ROLE, HELPER_ROLE]) {
    await db.delete(roleDefinition).where(eq(roleDefinition.name, name));
  }
  await db.delete(permissionGroup).where(eq(permissionGroup.name, GROUP));
  await db.delete(boardTerm).where(eq(boardTerm.name, UPCOMING_TERM));
}

/** A role below the board's top level that may manage people and roles. */
async function reset() {
  await db.delete(apiKey);
  await resetAccessTables();
  sections = await resetMembersAndSections(["Backend"]);
  await removeFixtures();

  adminId = await getAdminMemberId();
  session.memberId = adminId;
  janId = await createTestMember("Jan Kowalski", "active");
  managerId = await createTestMember("Opiekun", "active");

  const [group] = await db
    .insert(permissionGroup)
    .values({ name: GROUP })
    .returning();
  await db.insert(permissionGrant).values(
    ["members", "roles", "boards"].map((resource) => ({
      permissionGroupId: group.id,
      resource,
      action: "write",
    })),
  );
  const [managerRole] = await db
    .insert(roleDefinition)
    .values({ scope: "section", name: MANAGER_ROLE })
    .returning();
  await db.insert(roleDefinitionPermissionGroup).values({
    roleDefinitionId: managerRole.id,
    permissionGroupId: group.id,
  });
  await db.insert(roleAssignment).values({
    memberId: managerId,
    roleDefinitionId: managerRole.id,
    sectionId: sections.Backend,
  });
  const [helperRole] = await db
    .insert(roleDefinition)
    .values({ scope: "board", name: HELPER_ROLE })
    .returning();
  helperRoleId = helperRole.id;

  const [term] = await db
    .insert(boardTerm)
    .values({ name: UPCOMING_TERM, startsAt: new Date(2090, 0, 1) })
    .returning();
  upcomingTermId = term.id;
  const settings = await db.query.boardSettings.findFirst();
  activeTermId = settings?.activeBoardTermId ?? "";

  adminSecret = await createTestApiKey(adminId, "write");
  managerSecret = await createTestApiKey(managerId, "write");
}

async function assign(secret: string, body: object) {
  return postAssignment(
    apiRequest("/role-assignments", {
      method: "POST",
      secret,
      body: { memberId: janId, roleDefinitionId: helperRoleId, ...body },
    }),
  );
}

async function editMember(secret: string, id: string, body: object) {
  return patchMember(
    apiRequest(`/members/${id}`, { method: "PATCH", secret, body }),
    routeContext(id),
  );
}

async function readMember(secret: string, id: string) {
  const response = await getMember(
    apiRequest(`/members/${id}`, { secret }),
    routeContext(id),
  );
  const { data } = (await response.json()) as {
    data: Record<string, unknown>;
  };
  return data;
}

// eslint-disable-next-line vitest/require-top-level-describe -- once per file
afterAll(async () => {
  await resetMembersAndSections();
  await removeFixtures();
});

describe("upcoming board terms", () => {
  beforeEach(reset);

  it("only the top level assigns roles in them or moves their dates", async () => {
    const active = await assign(managerSecret, { boardTermId: activeTermId });
    expect(active.status).toBe(201);

    const refused = await assign(managerSecret, {
      boardTermId: upcomingTermId,
    });
    expect(refused.status).toBe(403);
    expect(await refused.json()).toMatchObject({ error: UPCOMING_TERM_DENIED });

    const allowed = await assign(adminSecret, {
      boardTermId: upcomingTermId,
      startedAt: NEXT_YEAR,
    });
    expect(allowed.status).toBe(201);
    const { data } = (await allowed.json()) as { data: { id: string } };
    const moved = await patchAssignment(
      apiRequest(`/role-assignments/${data.id}`, {
        method: "PATCH",
        secret: managerSecret,
        body: { startedAt: "2026-01-01" },
      }),
      routeContext(data.id),
    );
    expect(moved.status).toBe(403);
  });

  it("lets the top level withdraw an appointment that hasn't started", async () => {
    const created = await assign(adminSecret, {
      boardTermId: upcomingTermId,
      startedAt: NEXT_YEAR,
    });
    const { data } = (await created.json()) as { data: { id: string } };
    const withdrawn = await patchAssignment(
      apiRequest(`/role-assignments/${data.id}`, {
        method: "PATCH",
        secret: adminSecret,
        body: { endedAt: today() },
      }),
      routeContext(data.id),
    );
    expect(withdrawn.status).toBe(200);
    expect(await withdrawn.json()).toMatchObject({
      data: { startedAt: today(), endedAt: today() },
    });

    // The member form sends ended roles back, so it has to accept this one.
    await expect(
      updateMember(janId, {
        bio: "Opis",
        roleAssignments: [
          {
            roleDefinitionId: helperRoleId,
            boardTermId: upcomingTermId,
            sectionId: "",
            startedAt: today(),
            endedAt: today(),
          },
        ],
      }),
    ).resolves.toBeDefined();
  });

  it("stores a next-term role ended in the app the same way", async () => {
    const [row] = await db
      .insert(roleAssignment)
      .values({
        memberId: janId,
        roleDefinitionId: helperRoleId,
        boardTermId: upcomingTermId,
        startedAt: new Date(2090, 0, 1),
      })
      .returning();
    await endRoleAssignment(row.id);
    const ended = await db.query.roleAssignment.findFirst({
      where: eq(roleAssignment.id, row.id),
    });
    expect(ended?.endedAt).not.toBeNull();
    expect(ended?.startedAt).toEqual(ended?.endedAt);
  });

  it("moves upcoming-term dates in the member form only for the top level", async () => {
    await db.insert(roleAssignment).values({
      memberId: janId,
      roleDefinitionId: helperRoleId,
      boardTermId: upcomingTermId,
      startedAt: new Date(2090, 0, 1),
    });
    const form = (startedAt: string) => ({
      roleAssignments: [
        {
          roleDefinitionId: helperRoleId,
          boardTermId: upcomingTermId,
          sectionId: "",
          startedAt,
          endedAt: "",
        },
      ],
    });
    session.memberId = managerId;
    await expect(
      updateMember(janId, form("2090-01-01")),
    ).resolves.toBeDefined();
    await expect(updateMember(janId, form("2089-06-01"))).rejects.toThrow(
      UPCOMING_TERM_DENIED,
    );
    session.memberId = adminId;
    await expect(
      updateMember(janId, form("2089-06-01")),
    ).resolves.toBeDefined();
  });

  it("doesn't let lower levels move an upcoming term into the past", async () => {
    session.memberId = managerId;
    await expect(
      updateBoardTerm(upcomingTermId, {
        name: UPCOMING_TERM,
        startsAt: "2020-01-01",
        endsAt: "2020-12-31",
        description: "",
      }),
    ).rejects.toThrow(UPCOMING_TERM_DATES_DENIED);
    const term = await db.query.boardTerm.findFirst({
      where: eq(boardTerm.id, upcomingTermId),
    });
    expect(term?.startsAt).toEqual(new Date(2090, 0, 1));
  });

  it("doesn't let lower levels shift the active term past the next one", async () => {
    session.memberId = managerId;
    await expect(
      updateBoardTerm(activeTermId, {
        name: (await activeTermName()) ?? "",
        startsAt: "2095-01-01",
        endsAt: "",
        description: "",
      }),
    ).rejects.toThrow(UPCOMING_TERM_DATES_DENIED);
  });

  it("doesn't take another time on the same day for a date change", async () => {
    const stored = new Date(2090, 0, 1, 1);
    await db
      .update(boardTerm)
      .set({ startsAt: stored })
      .where(eq(boardTerm.id, upcomingTermId));
    session.memberId = managerId;
    await updateBoardTerm(upcomingTermId, {
      name: UPCOMING_TERM,
      startsAt: "2090-01-01",
      endsAt: "",
      description: "Nowy opis",
    });
    const term = await db.query.boardTerm.findFirst({
      where: eq(boardTerm.id, upcomingTermId),
    });
    expect(term).toMatchObject({ description: "Nowy opis", startsAt: stored });
  });

  it("lets lower levels fix the name of an upcoming term", async () => {
    session.memberId = managerId;
    await updateBoardTerm(upcomingTermId, {
      name: UPCOMING_TERM,
      startsAt: "2090-01-01",
      endsAt: "",
      description: "Poprawiony opis",
    });
    const term = await db.query.boardTerm.findFirst({
      where: eq(boardTerm.id, upcomingTermId),
    });
    expect(term?.description).toBe("Poprawiony opis");
  });

  it("refuses a future start in a past term", async () => {
    const [past] = await db
      .insert(boardTerm)
      .values({
        name: "Test: dawna kadencja",
        startsAt: new Date(1999, 0, 1),
        endsAt: new Date(2000, 0, 1),
      })
      .returning();
    const response = await assign(adminSecret, {
      boardTermId: past.id,
      startedAt: NEXT_YEAR,
    });
    await db.delete(boardTerm).where(eq(boardTerm.id, past.id));
    expect(response.status).toBe(400);
  });

  it("refuses a future start of a role that would work at once", async () => {
    const response = await assign(adminSecret, {
      boardTermId: activeTermId,
      startedAt: NEXT_YEAR,
    });
    expect(response.status).toBe(400);
    const ancient = await assign(adminSecret, {
      boardTermId: activeTermId,
      startedAt: "0001-01-01",
    });
    expect(ancient.status).toBe(400);
  });

  it("starts a next-term role with its term when no date is given", async () => {
    const response = await assign(adminSecret, {
      boardTermId: upcomingTermId,
    });
    expect(await response.json()).toMatchObject({
      data: { startedAt: "2090-01-01" },
    });
  });

  it("starts a role today when no date is given", async () => {
    const response = await assign(adminSecret, { boardTermId: activeTermId });
    expect(await response.json()).toMatchObject({
      data: { startedAt: today() },
    });
  });
});

describe("sign-in data of a higher account", () => {
  beforeEach(reset);

  const takeover = {
    emails: [
      { email: "admin@example.com", kind: "login" },
      { email: "intruz@example.com", kind: "login" },
    ],
  };

  it("can't be changed with a lower owner's key", async () => {
    const emails = await editMember(managerSecret, adminId, takeover);
    expect(emails.status).toBe(403);
    const index = await editMember(managerSecret, adminId, {
      studentIndex: "999999",
    });
    expect(index.status).toBe(403);
    expect(
      await db.query.memberEmail.findFirst({
        where: eq(memberEmail.email, "intruz@example.com"),
      }),
    ).toBeUndefined();
  });

  it("counts roles in the upcoming board term too", async () => {
    const president = await db.query.roleDefinition.findFirst({
      where: and(
        eq(roleDefinition.scope, "board"),
        eq(roleDefinition.name, "prezes"),
      ),
    });
    await db.insert(roleAssignment).values({
      memberId: janId,
      roleDefinitionId: president?.id ?? "",
      boardTermId: upcomingTermId,
      startedAt: new Date(2090, 0, 1),
    });
    const response = await editMember(managerSecret, janId, {
      emails: [{ email: "intruz@example.com", kind: "login" }],
    });
    expect(response.status).toBe(403);
  });

  it("doesn't let a key move its owner's GitHub access", async () => {
    const response = await editMember(managerSecret, managerId, {
      githubUsername: "intruz-gh",
    });
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({
      issues: [{ path: "githubUsername" }],
    });
  });

  it("saves the member form with the version its page computes", async () => {
    await assign(adminSecret, { boardTermId: activeTermId });
    const rows = await db.query.roleAssignment.findMany({
      where: eq(roleAssignment.memberId, janId),
      with: { roleDefinition: true },
    });
    const shown = rows.filter((row) => isMemberFormRole(row));
    await expect(
      updateMember(janId, {
        bio: "Opis",
        roleAssignmentsVersion: roleRowsVersion(shown),
        roleAssignments: shown.map((row) => ({
          roleDefinitionId: row.roleDefinitionId,
          boardTermId: row.boardTermId ?? "",
          sectionId: row.sectionId ?? "",
          startedAt: toFormDate(row.startedAt),
          endedAt: "",
        })),
      }),
    ).resolves.toBeDefined();
  });

  it("can't be changed with the owner's own key either", async () => {
    const response = await editMember(managerSecret, managerId, {
      emails: [{ email: "intruz@example.com", kind: "login" }],
    });
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({
      issues: [{ path: "emails" }],
    });
  });

  it("needs every grant of the person, not only a higher rank", async () => {
    // Rank 1, but with a grant the manager (members + roles) doesn't hold.
    const [group] = await db
      .insert(permissionGroup)
      .values({ name: `${GROUP} (projekty)` })
      .returning();
    await db.insert(permissionGrant).values({
      permissionGroupId: group.id,
      resource: "projects",
      action: "write",
    });
    const [role] = await db
      .insert(roleDefinition)
      .values({ scope: "section", name: `${HELPER_ROLE} (projekty)` })
      .returning();
    await db
      .insert(roleDefinitionPermissionGroup)
      .values({ roleDefinitionId: role.id, permissionGroupId: group.id });
    await db.insert(roleAssignment).values({
      memberId: janId,
      roleDefinitionId: role.id,
      sectionId: sections.Backend,
    });
    try {
      for (const body of [
        { emails: [{ email: "intruz@example.com", kind: "login" }] },
        { studentIndex: "999999" },
        { githubUsername: "intruz" },
        { discordHandleHint: "123456789012345678" },
      ]) {
        const response = await editMember(managerSecret, janId, body);
        expect(response.status).toBe(403);
      }
    } finally {
      await db
        .delete(roleAssignment)
        .where(eq(roleAssignment.roleDefinitionId, role.id));
      await db.delete(roleDefinition).where(eq(roleDefinition.id, role.id));
      await db.delete(permissionGroup).where(eq(permissionGroup.id, group.id));
    }
  });

  it("only the top level may change a next-term board member's sign-in data", async () => {
    await db.insert(roleAssignment).values({
      memberId: janId,
      roleDefinitionId: helperRoleId,
      boardTermId: upcomingTermId,
      startedAt: new Date(2090, 0, 1),
    });
    const response = await editMember(managerSecret, janId, {
      emails: [{ email: "intruz@example.com", kind: "login" }],
    });
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({
      error: UPCOMING_TERM_DENIED,
      issues: [{ path: "emails" }],
    });
    const allowed = await editMember(adminSecret, janId, {
      emails: [{ email: "jan@example.com", kind: "login" }],
    });
    expect(allowed.status).toBe(200);
  });

  it("refuses everything about a higher person", async () => {
    for (const body of [
      { discordHandleHint: "123456789012345678" },
      {
        emails: [
          { email: "admin@example.com", kind: "login" },
          { email: "powiadomienia@example.com", kind: "notification" },
        ],
      },
    ]) {
      const response = await editMember(managerSecret, adminId, body);
      expect(response.status).toBe(403);
      expect(await response.json()).toMatchObject({
        error: HIGHER_MEMBER_DENIED,
      });
    }
  });

  it("leaves lower accounts alone", async () => {
    const lower = await editMember(managerSecret, janId, {
      emails: [{ email: "jan@example.com", kind: "login" }],
      studentIndex: "123456",
    });
    expect(lower.status).toBe(200);
  });
});

describe("member form and role IDs", () => {
  beforeEach(reset);

  it("keeps the IDs of unchanged and re-dated roles", async () => {
    const created = await assign(adminSecret, { boardTermId: activeTermId });
    const { data } = (await created.json()) as {
      data: { id: string; startedAt: string };
    };
    const row = {
      roleDefinitionId: helperRoleId,
      boardTermId: activeTermId,
      sectionId: "",
      startedAt: data.startedAt,
      endedAt: "",
    };
    await updateMember(janId, { bio: "Nowy opis", roleAssignments: [row] });
    await updateMember(janId, {
      roleAssignments: [{ ...row, startedAt: "2026-01-02" }],
    });
    const rows = await db.query.roleAssignment.findMany({
      where: eq(roleAssignment.memberId, janId),
    });
    expect(rows.map(({ id }) => id)).toEqual([data.id]);
  });

  it("refuses a form opened before the roles changed", async () => {
    const created = await assign(adminSecret, { boardTermId: activeTermId });
    const { data } = (await created.json()) as {
      data: { id: string; startedAt: string };
    };
    const stale = roleRowsVersion([]);
    await expect(
      updateMember(janId, {
        bio: "Opis",
        roleAssignments: [],
        roleAssignmentsVersion: stale,
      }),
    ).rejects.toThrow(STALE_ROLES_MESSAGE);
    const rows = await db.query.roleAssignment.findMany({
      where: eq(roleAssignment.memberId, janId),
    });
    expect(rows.map(({ id }) => id)).toEqual([data.id]);
  });

  it("refuses a form opened before the member was changed elsewhere", async () => {
    const opened = await db.query.member.findFirst({
      where: eq(member.id, janId),
    });
    await editMember(adminSecret, janId, { status: "inactive" });
    await expect(
      updateMember(janId, {
        status: "active",
        loadedUpdatedAt: opened?.updatedAt.toISOString(),
      }),
    ).rejects.toThrow(STALE_FORM_MESSAGE);
    const saved = await db.query.member.findFirst({
      where: eq(member.id, janId),
    });
    expect(saved?.status).toBe("inactive");
  });

  it("refuses an outdated self-edit form as well", async () => {
    const opened = await db.query.member.findFirst({
      where: eq(member.id, janId),
    });
    await editMember(adminSecret, janId, { studentIndex: "123456" });
    session.memberId = janId;
    await expect(
      updateMember(janId, {
        studentIndex: "",
        loadedUpdatedAt: opened?.updatedAt.toISOString(),
      }),
    ).rejects.toThrow(STALE_FORM_MESSAGE);
  });

  it("saves a member with a next-term role unchanged", async () => {
    await db.insert(roleAssignment).values({
      memberId: janId,
      roleDefinitionId: helperRoleId,
      boardTermId: upcomingTermId,
      startedAt: new Date(2090, 0, 1),
    });
    session.memberId = managerId;
    await expect(
      updateMember(janId, {
        bio: "Opis",
        roleAssignments: [
          {
            roleDefinitionId: helperRoleId,
            boardTermId: upcomingTermId,
            sectionId: "",
            startedAt: "2090-01-01",
            endedAt: "",
          },
        ],
      }),
    ).resolves.toBeDefined();
  });
});

describe("gET /members/:id", () => {
  beforeEach(reset);

  it("shows e-mails and notes only to keys that may edit them", async () => {
    await editMember(adminSecret, janId, {
      emails: [{ email: "jan@example.com", kind: "login" }],
      hrNotes: "Notatka",
    });
    expect(await readMember(adminSecret, janId)).toMatchObject({
      fullName: "Jan Kowalski",
      emails: [{ email: "jan@example.com", kind: "login" }],
      hrNotes: "Notatka",
    });
    for (const secret of [
      await createTestApiKey(adminId, "read"),
      await createTestApiKey(janId, "write"),
      await createTestApiKey(null, "write"),
    ]) {
      const data = await readMember(secret, janId);
      expect(data).not.toHaveProperty("emails");
      expect(data).not.toHaveProperty("hrNotes");
    }
  });
});

describe("member form with an old section role without a section", () => {
  beforeEach(reset);

  it("can still be saved, but such a role can't be added", async () => {
    const role = await db.query.roleDefinition.findFirst({
      where: and(
        eq(roleDefinition.scope, "section"),
        eq(roleDefinition.name, "członek"),
      ),
    });
    const draft = {
      roleDefinitionId: role?.id ?? "",
      sectionId: "",
      startedAt: "2023-01-01",
      endedAt: "2023-06-01",
    };
    await expect(
      updateMember(janId, { roleAssignments: [draft] }),
    ).rejects.toThrow("Rola w sekcji wymaga wskazania sekcji.");

    await db.insert(roleAssignment).values({
      memberId: janId,
      roleDefinitionId: draft.roleDefinitionId,
      startedAt: new Date(2023, 0, 1),
      endedAt: new Date(2023, 5, 1),
    });
    await updateMember(janId, {
      status: "inactive",
      roleAssignments: [draft],
    });
    const saved = await db.query.member.findFirst({
      where: eq(member.id, janId),
      with: { roleAssignments: true },
    });
    expect(saved).toMatchObject({
      status: "inactive",
      roleAssignments: [{ sectionId: null }],
    });
  });
});
