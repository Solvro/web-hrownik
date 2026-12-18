import { desc, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { PATCH } from "@/app/api/v1/sections/[id]/route";
import { GET, POST } from "@/app/api/v1/sections/route";
import { db } from "@/db";
import { apiAuditEvent, apiKey } from "@/db/schema/api-keys";
import { section } from "@/db/schema/sections";

import {
  apiRequest,
  createTestApiKey,
  routeContext as idParameters,
} from "./api-helpers";
import {
  createMemberWithoutGrants,
  getAdminMemberId,
  resetMembersAndSections,
} from "./helpers";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

let sections: Record<string, string>;
let secret: string;

async function lastAudit() {
  return db.query.apiAuditEvent.findFirst({
    orderBy: desc(apiAuditEvent.createdAt),
  });
}

async function post(body: unknown, key: string | undefined = secret) {
  return POST(apiRequest("/sections", { method: "POST", secret: key, body }));
}

async function patchStatus(id: string, body: unknown) {
  const response = await patch(id, body);
  return response.status;
}

async function patch(id: string, body: unknown) {
  return PATCH(
    apiRequest(`/sections/${id}`, { method: "PATCH", secret, body }),
    idParameters(id),
  );
}

async function reset() {
  await db.delete(apiAuditEvent);
  await db.delete(apiKey);
  sections = await resetMembersAndSections(["Backend", "Frontend"]);
  secret = await createTestApiKey(await getAdminMemberId(), "write");
}

describe("aPI key access", () => {
  beforeEach(reset);

  it("defaults to read-only, like keys issued before writes existed", async () => {
    const [row] = await db
      .insert(apiKey)
      .values({ name: "Stary", keyHash: "hash", keyPrefix: "hrk_abc" })
      .returning();
    expect(row.access).toBe("read");
  });

  it("refuses writes without a key or with an unknown one", async () => {
    const anonymous = await POST(
      apiRequest("/sections", { method: "POST", body: { name: "DevOps" } }),
    );
    expect(anonymous.status).toBe(401);
    const unknown = await post({ name: "DevOps" }, "hrk_unknown");
    expect(unknown.status).toBe(401);
    expect(await lastAudit()).toBeUndefined();
  });

  it("lets a read key read but not write", async () => {
    const readSecret = await createTestApiKey(await getAdminMemberId(), "read");
    const read = await GET(apiRequest("/sections", { secret: readSecret }));
    expect(read.status).toBe(200);

    const write = await post({ name: "DevOps" }, readSecret);
    expect(write.status).toBe(403);
    expect(await db.query.section.findMany()).toHaveLength(2);
    expect(await lastAudit()).toMatchObject({
      outcome: "rejected",
      errorCode: "forbidden",
      changedFields: ["name"],
    });
  });

  it("refuses writes when the key has no owner", async () => {
    const response = await post(
      { name: "DevOps" },
      await createTestApiKey(null, "write"),
    );
    expect(response.status).toBe(403);
  });

  it("gives a write key no more than its owner's permissions", async () => {
    const response = await post(
      { name: "DevOps" },
      await createTestApiKey(await createMemberWithoutGrants(), "write"),
    );
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({
      code: "forbidden",
      error: "Tylko zarząd może tworzyć sekcje.",
    });
  });
});

describe("pOST /sections", () => {
  beforeEach(reset);

  it("creates a section and records who did it", async () => {
    const response = await post({ name: " DevOps ", description: null });
    expect(response.status).toBe(201);
    const body = (await response.json()) as { data: { id: string } };
    expect(body).toMatchObject({
      status: "saved",
      data: { name: "DevOps", description: null },
      platforms: [],
    });
    expect(await lastAudit()).toMatchObject({
      source: "api",
      command: "create_section",
      entityType: "section",
      entityId: body.data.id,
      actorMemberId: await getAdminMemberId(),
      apiKeyName: "Test write",
      changedFields: ["name", "description"],
      outcome: "saved",
      errorCode: null,
    });
  });

  it("reports a taken name as a conflict", async () => {
    const response = await post({ name: "Backend" });
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({
      error: "Sekcja o tej nazwie już istnieje.",
      issues: [{ path: "name" }],
    });
  });

  it.each([
    ["not JSON", "{", 400],
    ["not an object", [1], 400],
    ["a missing name", {}, 400],
    ["a too short name", { name: "x" }, 400],
    ["an unknown field", { name: "DevOps", admin: true }, 400],
    ["an unstorable character", { name: "Dev\u0000Ops" }, 400],
    ["a too large body", { name: "x".repeat(300_000) }, 413],
  ])("refuses %s", async (_, body, status) => {
    const response = await post(body);
    expect(response.status).toBe(status);
    expect(await db.query.section.findMany()).toHaveLength(2);
  });

  it("points at unknown fields and confirmation problems", async () => {
    const unknown = await post({ name: "DevOps", nmae: 1 });
    expect(await unknown.json()).toMatchObject({
      issues: [{ path: "nmae", message: "Nieznane pole." }],
    });
    const confirmation = await post({
      name: "DevOps",
      confirmation: { platforms: { github: { apply: true } } },
    });
    expect(await confirmation.json()).toMatchObject({
      issues: [{ path: "confirmation.platforms.github.fingerprint" }],
    });
  });

  it("names the invalid field", async () => {
    const response = await post({ name: "x" });
    expect(await response.json()).toMatchObject({
      code: "invalid",
      issues: [{ path: "name" }],
    });
  });
});

describe("pATCH /sections/:id", () => {
  beforeEach(reset);

  it("changes only the given fields and clears with null", async () => {
    const id = sections.Backend;
    await patch(id, { description: "Serwery" });
    expect(await patchStatus(id, { name: "Back-end" })).toBe(200);
    expect(
      await db.query.section.findFirst({ where: eq(section.id, id) }),
    ).toMatchObject({ name: "Back-end", description: "Serwery" });

    await patch(id, { description: null });
    expect(
      await db.query.section.findFirst({ where: eq(section.id, id) }),
    ).toMatchObject({ name: "Back-end", description: null });
  });

  it("refuses a missing section, an empty edit and an ID in the body", async () => {
    expect(await patchStatus("missing", { name: "Nowa" })).toBe(404);
    expect(await lastAudit()).toMatchObject({
      entityId: "missing",
      outcome: "rejected",
      errorCode: "not_found",
    });
    const id = sections.Backend;
    expect(await patchStatus(id, {})).toBe(400);
    expect(await patchStatus(id, { name: "Nowa", sectionId: "x" })).toBe(400);
  });
});
