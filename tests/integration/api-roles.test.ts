import { and, desc, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { PATCH } from "@/app/api/v1/role-assignments/[id]/route";
import { POST } from "@/app/api/v1/role-assignments/route";
import { GET } from "@/app/api/v1/roles/route";
import { db } from "@/db";
import { apiAuditEvent, apiKey } from "@/db/schema/api-keys";
import { boardTerm } from "@/db/schema/boards";
import { project } from "@/db/schema/projects";
import { roleAssignment, roleDefinition } from "@/db/schema/roles";
import { today } from "@/lib/api/commands/dates";
import { ROLE_HIERARCHY_DENIED } from "@/lib/roles/messages";

import { createTestMember, resetAccessTables } from "./access-helpers";
import { apiRequest, createTestApiKey, routeContext } from "./api-helpers";
import {
  createProjectLeader,
  getAdminMemberId,
  resetMembersAndSections,
} from "./helpers";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

type Scope = (typeof roleDefinition.$inferSelect)["scope"];

let sections: Record<string, string>;
let secret: string;
let janId: string;
let projectId: string;
let boardTermId: string;

async function roleId(scope: Scope, name: string) {
  const role = await db.query.roleDefinition.findFirst({
    where: and(eq(roleDefinition.scope, scope), eq(roleDefinition.name, name)),
  });
  return role?.id ?? "";
}

async function post(body: unknown, key = secret) {
  return POST(
    apiRequest("/role-assignments", { method: "POST", secret: key, body }),
  );
}

async function patch(id: string, body: unknown, key = secret) {
  return PATCH(
    apiRequest(`/role-assignments/${id}`, {
      method: "PATCH",
      secret: key,
      body,
    }),
    routeContext(id),
  );
}

async function assignmentsOf(memberId: string) {
  return db.query.roleAssignment.findMany({
    where: eq(roleAssignment.memberId, memberId),
  });
}

async function joinBackend() {
  const response = await post({
    memberId: janId,
    roleDefinitionId: await roleId("section", "członek"),
    sectionId: sections.Backend,
    startedAt: "2026-01-10",
  });
  expect(response.status).toBe(201);
  const { data } = (await response.json()) as { data: { id: string } };
  return data.id;
}

async function reset() {
  await db.delete(apiAuditEvent);
  await db.delete(apiKey);
  await resetAccessTables();
  sections = await resetMembersAndSections(["Backend", "Frontend"]);
  await db.delete(project);
  const [created] = await db
    .insert(project)
    .values({ name: "ToPWR", slug: "topwr" })
    .returning();
  projectId = created.id;
  const settings = await db.query.boardSettings.findFirst();
  boardTermId = settings?.activeBoardTermId ?? "";
  janId = await createTestMember("Jan Kowalski", "active");
  secret = await createTestApiKey(await getAdminMemberId(), "write");
}

describe("gET /roles", () => {
  beforeEach(reset);

  it("lists role definitions by scope without their permissions", async () => {
    const response = await GET(
      apiRequest("/roles?scope=project&include=permissionGroups", {
        secret: await createTestApiKey(null, "read"),
      }),
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as { data: unknown[] };
    expect(body.data).toEqual([
      {
        id: await roleId("project", "Product Owner"),
        name: "Product Owner",
        scope: "project",
      },
    ]);
  });
});

describe("pOST /role-assignments", () => {
  beforeEach(reset);

  it("assigns section, board and project roles", async () => {
    await joinBackend();
    const board = await post({
      memberId: janId,
      roleDefinitionId: await roleId("board", "sekretarz"),
      boardTermId,
    });
    expect(board.status).toBe(201);
    const inProject = await post({
      memberId: janId,
      roleDefinitionId: await roleId("project", "Product Owner"),
      projectId,
    });
    expect(inProject.status).toBe(201);
    expect(await inProject.json()).toMatchObject({
      data: {
        memberId: janId,
        projectId,
        startedAt: today(),
        endedAt: null,
      },
    });
    const rows = await assignmentsOf(janId);
    expect(
      rows
        .map((row) => row.sectionId ?? row.boardTermId ?? row.projectId)
        .toSorted((a, b) => (a ?? "").localeCompare(b ?? "")),
    ).toEqual(
      [sections.Backend, boardTermId, projectId].toSorted((a, b) =>
        a.localeCompare(b),
      ),
    );
  });

  it("refuses targets that don't match the role or don't exist", async () => {
    const memberRole = await roleId("section", "członek");
    const boardRole = await roleId("board", "sekretarz");
    const base = { memberId: janId, roleDefinitionId: memberRole };
    const cases: [unknown, number][] = [
      [base, 400],
      [{ ...base, boardTermId }, 400],
      [{ ...base, sectionId: sections.Backend, boardTermId }, 400],
      [{ ...base, sectionId: "missing" }, 404],
      [{ ...base, sectionId: sections.Backend, memberId: "missing" }, 404],
      [{ ...base, roleDefinitionId: "missing" }, 404],
      [{ ...base, roleDefinitionId: boardRole, boardTermId: "missing" }, 404],
      [
        {
          ...base,
          roleDefinitionId: await roleId("project_team", "programista"),
          projectId,
        },
        400,
      ],
    ];
    for (const [body, status] of cases) {
      const response = await post(body);
      expect(response.status).toBe(status);
    }
    expect(await assignmentsOf(janId)).toEqual([]);
  });

  it("refuses a repeated active role, but not a finished one", async () => {
    await joinBackend();
    const body = {
      memberId: janId,
      roleDefinitionId: await roleId("section", "członek"),
      sectionId: sections.Backend,
    };
    const repeated = await post(body);
    expect(repeated.status).toBe(409);
    const history = await post({
      ...body,
      startedAt: "2024-10-01",
      endedAt: "2025-06-30",
    });
    expect(history.status).toBe(201);
    expect(await assignmentsOf(janId)).toHaveLength(2);
  });

  it("refuses impossible dates", async () => {
    const body = {
      memberId: janId,
      roleDefinitionId: await roleId("section", "członek"),
      sectionId: sections.Backend,
    };
    for (const dates of [
      { startedAt: "2026-02-30" },
      { startedAt: "" },
      { startedAt: "2026-02-01", endedAt: "2026-01-01" },
      { startedAt: "2026-02-01", endedAt: "2999-01-01" },
      { endedAt: "2026-01-01" },
    ]) {
      const response = await post({ ...body, ...dates });
      expect(response.status).toBe(400);
    }
    expect(await assignmentsOf(janId)).toEqual([]);
  });
});

describe("pATCH /role-assignments/:id", () => {
  beforeEach(reset);

  it("ends, corrects and reopens a role", async () => {
    const id = await joinBackend();
    const ended = await patch(id, { endedAt: "2026-06-30" });
    expect(await ended.json()).toMatchObject({
      data: { startedAt: "2026-01-10", endedAt: "2026-06-30" },
    });
    const corrected = await patch(id, { startedAt: "2025-12-01" });
    expect(await corrected.json()).toMatchObject({
      data: { startedAt: "2025-12-01", endedAt: "2026-06-30" },
    });
    const reopened = await patch(id, { endedAt: null });
    expect(await reopened.json()).toMatchObject({
      data: { startedAt: "2025-12-01", endedAt: null },
    });
    expect(
      await db.query.apiAuditEvent.findFirst({
        orderBy: desc(apiAuditEvent.createdAt),
      }),
    ).toMatchObject({
      command: "update_role_assignment",
      entityType: "role_assignment",
      entityId: id,
      changedFields: ["endedAt"],
      outcome: "saved",
    });
  });

  it("can end a role on the day it started", async () => {
    const response = await post({
      memberId: janId,
      roleDefinitionId: await roleId("section", "członek"),
      sectionId: sections.Backend,
    });
    const { data } = (await response.json()) as { data: { id: string } };
    const ended = await patch(data.id, { endedAt: today() });
    expect(ended.status).toBe(200);
  });

  it("doesn't reopen a role the person holds again", async () => {
    const id = await joinBackend();
    await patch(id, { endedAt: "2026-06-30" });
    await joinBackend();
    const response = await patch(id, { endedAt: null });
    expect(response.status).toBe(409);
  });

  it("refuses bad edits", async () => {
    const id = await joinBackend();
    const cases: [string, unknown, number][] = [
      ["missing", { endedAt: "2026-06-30" }, 404],
      [id, {}, 400],
      [id, { startedAt: null }, 400],
      [id, { endedAt: "" }, 400],
      [id, { endedAt: "2026-01-09" }, 400],
      [id, { endedAt: "2999-01-01" }, 400],
      [id, { sectionId: sections.Frontend }, 400],
    ];
    for (const [target, body, status] of cases) {
      const response = await patch(target, body);
      expect(response.status).toBe(status);
    }
    const [row] = await assignmentsOf(janId);
    expect(row).toMatchObject({ endedAt: null, sectionId: sections.Backend });
  });
});

describe("authority of the key's owner", () => {
  beforeEach(reset);

  it("can't change the owner's own board role", async () => {
    const adminId = await getAdminMemberId();
    const own = await db.query.roleAssignment.findFirst({
      where: and(
        eq(roleAssignment.memberId, adminId),
        eq(roleAssignment.boardTermId, boardTermId),
      ),
    });
    const response = await patch(own?.id ?? "", { endedAt: "2026-12-01" });
    // The seeded role started "now", so compare only when the date is valid.
    expect([400, 403]).toContain(response.status);
    const endedToday = await patch(own?.id ?? "", { endedAt: today() });
    expect(endedToday.status).toBe(403);
    expect(await endedToday.json()).toEqual({
      code: "forbidden",
      error: ROLE_HIERARCHY_DENIED,
    });
    expect(
      await db.query.roleAssignment.findFirst({
        where: eq(roleAssignment.id, own?.id ?? ""),
      }),
    ).toMatchObject({ endedAt: null });
  });

  it("stops working as soon as the owner loses their role", async () => {
    const assigned = await post({
      memberId: janId,
      roleDefinitionId: await roleId("board", "wiceprezes"),
      boardTermId,
    });
    const { data } = (await assigned.json()) as { data: { id: string } };
    const key = await createTestApiKey(janId, "write");
    const otherId = await createTestMember("Anna Nowak", "active");
    const body = {
      memberId: otherId,
      roleDefinitionId: await roleId("section", "członek"),
    };
    const before = await post({ ...body, sectionId: sections.Backend }, key);
    expect(before.status).toBe(201);

    await patch(data.id, { endedAt: today() });
    const after = await post({ ...body, sectionId: sections.Frontend }, key);
    expect(after.status).toBe(403);
  });

  it("lets a project leader manage project roles only in their project", async () => {
    const leaderId = await createProjectLeader(projectId);
    const key = await createTestApiKey(leaderId, "write");
    const [other] = await db
      .insert(project)
      .values({ name: "Inny", slug: "inny" })
      .returning();
    const [zeroGrantRole] = await db
      .insert(roleDefinition)
      .values({ scope: "project", name: "Obserwator" })
      .returning();
    const body = { memberId: janId, roleDefinitionId: zeroGrantRole.id };

    const own = await post({ ...body, projectId }, key);
    expect(own.status).toBe(201);
    const foreign = await post({ ...body, projectId: other.id }, key);
    expect(foreign.status).toBe(403);
    // A role as high as the leader's own.
    const equal = await post(
      {
        memberId: janId,
        roleDefinitionId: await roleId("project", "Product Owner"),
        projectId,
      },
      key,
    );
    expect(equal.status).toBe(403);
    const section = await post(
      {
        memberId: janId,
        roleDefinitionId: await roleId("section", "członek"),
        sectionId: sections.Backend,
      },
      key,
    );
    expect(section.status).toBe(403);

    const { data } = (await own.json()) as { data: { id: string } };
    const ended = await patch(data.id, { endedAt: today() }, key);
    expect(ended.status).toBe(200);

    await db.delete(project);
    await db
      .delete(roleDefinition)
      .where(eq(roleDefinition.id, zeroGrantRole.id));
  });

  it("keeps the other term and section of a role apart", async () => {
    const [term] = await db
      .insert(boardTerm)
      .values({ name: "Przyszła kadencja" })
      .returning();
    const body = {
      memberId: janId,
      roleDefinitionId: await roleId("board", "sekretarz"),
    };
    const current = await post({ ...body, boardTermId });
    const next = await post({ ...body, boardTermId: term.id });
    expect([current.status, next.status]).toEqual([201, 201]);
    await db.delete(boardTerm).where(eq(boardTerm.id, term.id));
  });
});
