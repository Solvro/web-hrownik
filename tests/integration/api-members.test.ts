import { desc, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { PATCH } from "@/app/api/v1/members/[id]/route";
import { POST } from "@/app/api/v1/members/route";
import { POST as assignRole } from "@/app/api/v1/role-assignments/route";
import { db } from "@/db";
import { accessOperationBatch, accessRule } from "@/db/schema/access";
import { apiAuditEvent, apiKey } from "@/db/schema/api-keys";
import { member, memberEmail, memberHrNote } from "@/db/schema/members";
import { roleAssignment, roleDefinition } from "@/db/schema/roles";
import { STALE_PREVIEW_MESSAGE } from "@/lib/access/messages";
import {
  registerAccessProvider,
  unregisterAccessProvider,
} from "@/lib/access/providers/registry";
import { getSectionMemberRole } from "@/lib/members/create-member";

import { discordRole } from "../fixtures/access";
import type { FakeProvider } from "../fixtures/fake-access-provider";
import { createFakeProvider } from "../fixtures/fake-access-provider";
import {
  createTestMember,
  insertRule,
  linkAccount,
  membershipsOf,
  resetAccessTables,
} from "./access-helpers";
import { apiRequest, createTestApiKey, routeContext } from "./api-helpers";
import {
  createMemberWithoutGrants,
  getAdminMemberId,
  resetMembersAndSections,
} from "./helpers";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

interface SavedBody {
  status: "saved";
  data: { id: string };
  platforms: {
    platform: string;
    operations: { status: string; inviteUrl: string | null }[];
  }[];
  notApplied: { operations: unknown[]; blocked: { reason: string }[] }[];
}

interface PreviewBody {
  status: "confirmation_required";
  message: string;
  platforms: {
    platform: string;
    fingerprint: string;
    operations: { description: string; destructive: boolean }[];
    blocked: unknown[];
  }[];
}

let sections: Record<string, string>;
let secret: string;

async function reset() {
  await db.delete(apiAuditEvent);
  await db.delete(apiKey);
  await resetAccessTables();
  sections = await resetMembersAndSections(["Backend", "Frontend"]);
  secret = await createTestApiKey(await getAdminMemberId(), "write");
}

async function post(body: unknown) {
  return POST(apiRequest("/members", { method: "POST", secret, body }));
}

async function patch(id: string, body: unknown, key = secret) {
  return PATCH(
    apiRequest(`/members/${id}`, { method: "PATCH", secret: key, body }),
    routeContext(id),
  );
}

async function findMember(id: string) {
  return db.query.member.findFirst({ where: eq(member.id, id) });
}

async function audits() {
  return db.query.apiAuditEvent.findMany({
    orderBy: desc(apiAuditEvent.createdAt),
  });
}

const newMember = {
  fullName: "Nowa Osoba",
  status: "new",
  emails: [{ email: "Nowa@Example.com", kind: "login" }],
};

describe("pOST /members", () => {
  beforeEach(reset);

  it("creates a member with e-mails, a note and a section role", async () => {
    const role = await getSectionMemberRole(db);
    const response = await post({
      ...newMember,
      studyYear: "I inżynierski",
      bio: null,
      hrNotes: "Tajne",
      roleAssignments: [
        {
          roleDefinitionId: role.id,
          sectionId: sections.Backend,
          startedAt: "2026-10-01",
        },
      ],
    });
    expect(response.status).toBe(201);
    const body = (await response.json()) as SavedBody;
    expect(body.data).toEqual({
      id: body.data.id,
      fullName: "Nowa Osoba",
      status: "new",
    });
    const { id } = body.data;
    expect(await findMember(id)).toMatchObject({
      studyYear: "I inżynierski",
      bio: null,
    });
    expect(
      await db.query.memberEmail.findMany({
        where: eq(memberEmail.memberId, id),
      }),
    ).toMatchObject([{ email: "nowa@example.com", kind: "login" }]);
    expect(
      await db.query.roleAssignment.findMany({
        where: eq(roleAssignment.memberId, id),
      }),
    ).toMatchObject([{ sectionId: sections.Backend, endedAt: null }]);

    const [audit] = await audits();
    expect(audit).toMatchObject({
      command: "create_member",
      entityId: id,
      outcome: "saved",
    });
    // Names of fields, never their values.
    expect(audit.changedFields).toContain("hrNotes");
    expect(JSON.stringify(audit)).not.toContain("Tajne");
  });

  it("names the starting role a refusal is about", async () => {
    const sectionRole = await db.query.roleDefinition.findFirst({
      where: eq(roleDefinition.scope, "section"),
    });
    const response = await post({
      fullName: "Ola Nowa",
      status: "new",
      emails: [{ email: "ola@example.com", kind: "login" }],
      roleAssignments: [
        { roleDefinitionId: sectionRole?.id ?? "", sectionId: "missing" },
        { roleDefinitionId: sectionRole?.id ?? "" },
      ],
    });
    expect(await response.json()).toMatchObject({
      issues: [{ path: "roleAssignments.0.sectionId" }],
    });
  });

  it("refuses bad data without saving anything", async () => {
    const role = await getSectionMemberRole(db);
    const inSection = {
      roleDefinitionId: role.id,
      sectionId: sections.Backend,
    };
    const invalid = [
      { ...newMember, emails: [] },
      { ...newMember, emails: [{ email: "nie-mail", kind: "login" }] },
      { ...newMember, status: "boss" },
      { ...newMember, fullName: null },
      { ...newMember, userId: "x" },
      { ...newMember, roleAssignments: [{ roleDefinitionId: role.id }] },
      { ...newMember, roleAssignments: [inSection, inSection] },
    ];
    for (const body of invalid) {
      const response = await post(body);
      expect(response.status).toBe(400);
    }
    expect(await db.query.member.findMany()).toHaveLength(1);
  });

  it("reports a taken e-mail as a conflict", async () => {
    await post(newMember);
    const response = await post({ ...newMember, fullName: "Ktoś Inny" });
    expect(response.status).toBe(409);
    expect(await db.query.member.findMany()).toHaveLength(2);
  });
});

describe("pATCH /members/:id", () => {
  beforeEach(reset);

  it("changes one field and leaves e-mails, roles and notes alone", async () => {
    const id = await createTestMember("Jan Kowalski", "active", [
      sections.Backend,
    ]);
    await db.insert(memberEmail).values({ memberId: id, email: "jan@x.pl" });
    await db.insert(memberHrNote).values({ memberId: id, content: "Notatka" });
    await db.update(member).set({ bio: "Opis" }).where(eq(member.id, id));
    const rolesBefore = await db.query.roleAssignment.findMany({
      where: eq(roleAssignment.memberId, id),
    });

    const response = await patch(id, { fullName: "Jan Nowak" });
    expect(response.status).toBe(200);
    expect(await findMember(id)).toMatchObject({
      fullName: "Jan Nowak",
      status: "active",
      bio: "Opis",
    });
    expect(await db.query.memberEmail.findMany()).toContainEqual(
      expect.objectContaining({ memberId: id, email: "jan@x.pl" }),
    );
    expect(await db.query.memberHrNote.findMany()).toMatchObject([
      { memberId: id, content: "Notatka" },
    ]);
    expect(
      await db.query.roleAssignment.findMany({
        where: eq(roleAssignment.memberId, id),
      }),
    ).toEqual(rolesBefore);
  });

  it("clears with null and replaces the e-mail list", async () => {
    const id = await createTestMember("Jan Kowalski", "active");
    await db.insert(memberEmail).values({ memberId: id, email: "jan@x.pl" });
    await db.update(member).set({ bio: "Opis" }).where(eq(member.id, id));
    await patch(id, {
      bio: null,
      emails: [{ email: "nowy@x.pl", kind: "notification" }],
    });
    expect(await findMember(id)).toMatchObject({ bio: null });
    expect(
      await db.query.memberEmail.findMany({
        where: eq(memberEmail.memberId, id),
      }),
    ).toMatchObject([{ email: "nowy@x.pl" }]);
  });

  it("refuses a missing member, an empty edit, roles and own parent", async () => {
    const id = await createTestMember("Jan Kowalski", "active");
    const cases: [string, unknown, number][] = [
      ["missing", { bio: "x" }, 404],
      ["missing", { hrNotes: "x" }, 404],
      [id, {}, 400],
      [id, { roleAssignments: [] }, 400],
      [id, { parentId: id }, 400],
      [id, { emails: [] }, 400],
    ];
    for (const [target, body, status] of cases) {
      const response = await patch(target, body);
      expect(response.status).toBe(status);
    }
  });

  it("limits an owner without members:write to their own editable fields", async () => {
    const ownerId = await createMemberWithoutGrants();
    const otherId = await createTestMember("Obca", "active");
    const key = await createTestApiKey(ownerId, "write");

    const own = await patch(ownerId, { studyField: "Informatyka" }, key);
    expect(own.status).toBe(200);
    const hidden = await patch(ownerId, { status: "honorary" }, key);
    expect(hidden.status).toBe(403);
    expect(await hidden.json()).toMatchObject({
      error: "Brak uprawnień do zmiany pól: status.",
    });
    const other = await patch(otherId, { studyField: "Informatyka" }, key);
    expect(other.status).toBe(403);
    expect(await findMember(ownerId)).toMatchObject({
      studyField: "Informatyka",
      status: "active",
    });
  });
});

function decision(apply: boolean, fingerprint?: string) {
  return { platforms: { discord: { apply, fingerprint } } };
}

describe("confirming platform changes", () => {
  const BACKEND_ROLE = discordRole("backend");
  let discord: FakeProvider;
  let janId: string;
  let janAccountId: string;

  beforeEach(async () => {
    await reset();
    discord = createFakeProvider("discord");
    registerAccessProvider(discord);
    await insertRule(discord.root, {
      subjectType: "member_status",
      statuses: ["new", "active", "honorary"],
    });
    await insertRule(BACKEND_ROLE, {
      subjectType: "section",
      subjectId: sections.Backend,
    });
    janId = await createTestMember("Jan Kowalski", "active", [
      sections.Backend,
    ]);
    janAccountId = await linkAccount(discord, janId, "1", [
      discord.root,
      BACKEND_ROLE,
    ]);
  });

  afterEach(() => {
    unregisterAccessProvider("discord");
  });

  async function previewInactive() {
    const response = await patch(janId, { status: "inactive" });
    expect(response.status).toBe(428);
    return (await response.json()) as PreviewBody;
  }

  it("shows the changes first and saves nothing", async () => {
    const body = await previewInactive();
    expect(body).toMatchObject({
      status: "confirmation_required",
      platforms: [
        {
          platform: "discord",
          operations: [{ member: "Jan Kowalski", destructive: true }],
          blocked: [],
        },
      ],
    });
    expect(await findMember(janId)).toMatchObject({ status: "active" });
    expect(discord.executed).toEqual([]);
    expect(await audits()).toEqual([]);
  });

  it("applies the confirmed plan", async () => {
    const { platforms } = await previewInactive();
    const response = await patch(janId, {
      status: "inactive",
      confirmation: decision(true, platforms[0].fingerprint),
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      status: "saved",
      platforms: [
        { platform: "discord", operations: [{ status: "succeeded" }] },
      ],
      notApplied: [],
    });
    expect(await findMember(janId)).toMatchObject({ status: "inactive" });
    expect(await membershipsOf(janAccountId)).toEqual([]);
    expect(await db.query.accessOperationBatch.findFirst()).toMatchObject({
      origin: "api.member.update",
      createdByMemberId: await getAdminMemberId(),
    });
    expect(await audits()).toMatchObject([
      { outcome: "saved", changedFields: ["status"] },
    ]);
  });

  it("saves only in HRownik when the platform is declined", async () => {
    const response = await patch(janId, {
      status: "inactive",
      confirmation: { platforms: { discord: { apply: false } } },
    });
    expect(response.status).toBe(200);
    const body = (await response.json()) as SavedBody;
    expect(body.platforms).toEqual([]);
    expect(body.notApplied[0].operations).toHaveLength(1);
    expect(discord.executed).toEqual([]);
    expect(await findMember(janId)).toMatchObject({ status: "inactive" });
    expect(await db.query.accessOperationBatch.findMany()).toEqual([]);
  });

  it("asks again when the plan changed since the preview", async () => {
    const { platforms } = await previewInactive();
    await db
      .update(accessRule)
      .set({ statuses: ["new", "active", "honorary", "inactive"] })
      .where(eq(accessRule.subjectType, "member_status"));
    await insertRule(discordRole("archiwum"), {
      subjectType: "member_status",
      statuses: ["inactive"],
    });
    const response = await patch(janId, {
      status: "inactive",
      confirmation: decision(true, platforms[0].fingerprint),
    });
    expect(response.status).toBe(428);
    const body = (await response.json()) as PreviewBody;
    expect(body.message).toBe(STALE_PREVIEW_MESSAGE);
    expect(body.platforms[0].fingerprint).not.toBe(platforms[0].fingerprint);
    expect(await findMember(janId)).toMatchObject({ status: "active" });
    expect(discord.executed).toEqual([]);
  });

  it("refuses a malformed confirmation", async () => {
    for (const confirmation of [
      decision(true),
      { platforms: { slack: { apply: false } } },
      true,
    ]) {
      const response = await patch(janId, { status: "inactive", confirmation });
      expect(response.status).toBe(400);
    }
    expect(await findMember(janId)).toMatchObject({ status: "active" });
  });

  it("returns the invite link of a new member", async () => {
    const preview = await post(newMember);
    expect(preview.status).toBe(428);
    expect(await db.query.member.findMany()).toHaveLength(2);
    const { platforms } = (await preview.json()) as PreviewBody;
    const response = await post({
      ...newMember,
      confirmation: decision(true, platforms[0].fingerprint),
    });
    expect(response.status).toBe(201);
    const body = (await response.json()) as SavedBody;
    expect(body.platforms[0].operations[0].inviteUrl).toMatch(
      /^https:\/\/discord\.gg\//,
    );
    expect(
      JSON.stringify(await db.select().from(accessOperationBatch)),
    ).not.toContain("discord.gg");
  });

  it("names what stays blocked after applying the rest", async () => {
    const id = await createTestMember("Bez Konta", "inactive");
    await insertRule(discordRole("nieaktywni"), {
      subjectType: "member_status",
      statuses: ["honorary"],
    });
    const response = await patch(id, { status: "honorary" });
    const body = (await response.json()) as PreviewBody;
    // The invite link is executable; the role waits for the account.
    expect(response.status).toBe(428);
    expect(body.platforms[0].operations).toHaveLength(1);
    expect(body.platforms[0].blocked).toHaveLength(1);

    const saved = await patch(id, {
      status: "honorary",
      confirmation: decision(true, body.platforms[0].fingerprint),
    });
    expect(saved.status).toBe(200);
    const result = (await saved.json()) as SavedBody;
    expect(result.notApplied[0]).toMatchObject({
      operations: [],
      blocked: [{ reason: expect.any(String) as string }],
    });
  });

  it("saves at once when every platform change is blocked", async () => {
    const id = await createTestMember("Bez Konta", "active");
    await insertRule(discordRole("archiwum"), {
      subjectType: "section",
      subjectId: sections.Frontend,
    });
    const role = await getSectionMemberRole(db);
    const response = await assignRole(
      apiRequest("/role-assignments", {
        method: "POST",
        secret,
        body: {
          memberId: id,
          roleDefinitionId: role.id,
          sectionId: sections.Frontend,
        },
      }),
    );
    expect(response.status).toBe(201);
    const body = (await response.json()) as SavedBody;
    expect(body.platforms).toEqual([]);
    expect(body.notApplied[0].blocked).toHaveLength(1);
    expect(discord.executed).toEqual([]);
  });

  it("doesn't ask when the change has no effect on platforms", async () => {
    const response = await patch(janId, { bio: "Opis" });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ platforms: [] });
  });
});
