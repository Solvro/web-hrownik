import { and, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { updateMember } from "@/actions/members";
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
import { UPCOMING_TERM_DENIED } from "@/lib/roles/messages";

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
let upcomingTermId: string;
let activeTermId: string;
let helperRoleId: string;

/** A role below the board's top level that may manage people and roles. */
async function reset() {
  await db.delete(apiKey);
  await resetAccessTables();
  sections = await resetMembersAndSections(["Backend"]);
  for (const name of [MANAGER_ROLE, HELPER_ROLE]) {
    await db.delete(roleDefinition).where(eq(roleDefinition.name, name));
  }
  await db.delete(permissionGroup).where(eq(permissionGroup.name, GROUP));
  await db.delete(boardTerm).where(eq(boardTerm.name, UPCOMING_TERM));

  adminId = await getAdminMemberId();
  session.memberId = adminId;
  janId = await createTestMember("Jan Kowalski", "active");
  const managerId = await createTestMember("Opiekun", "active");

  const [group] = await db
    .insert(permissionGroup)
    .values({ name: GROUP })
    .returning();
  await db.insert(permissionGrant).values(
    ["members", "roles"].map((resource) => ({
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

  it("leaves other edits and lower accounts alone", async () => {
    const other = await editMember(managerSecret, adminId, {
      emails: [
        { email: "admin@example.com", kind: "login" },
        { email: "powiadomienia@example.com", kind: "notification" },
      ],
    });
    expect(other.status).toBe(200);
    const lower = await editMember(managerSecret, janId, {
      emails: [{ email: "jan@example.com", kind: "login" }],
      studentIndex: "123456",
    });
    expect(lower.status).toBe(200);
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
