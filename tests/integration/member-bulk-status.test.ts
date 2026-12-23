import { eq, inArray } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  previewBulkMemberStatus,
  updateBulkMemberStatus,
} from "@/actions/members";
import { db } from "@/db";
import { member } from "@/db/schema/members";
import {
  permissionGrant,
  permissionGroup,
  roleAssignment,
  roleDefinition,
  roleDefinitionPermissionGroup,
} from "@/db/schema/roles";
import { getDiscrepancies } from "@/lib/access/discrepancies";
import type { AccessApprovals, AccessPreview } from "@/lib/access/operations";
import { STALE_PREVIEW_MESSAGE } from "@/lib/access/operations";
import {
  registerAccessProvider,
  unregisterAccessProvider,
} from "@/lib/access/providers/registry";
import { describeActionError } from "@/lib/action-error";
import {
  HIGHER_BULK_MEMBERS_DENIED,
  isRoleAuthorityError,
} from "@/lib/roles/messages";
import { MEMBER_BULK_LIMIT } from "@/lib/schemas/members";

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
import {
  createMemberWithoutGrants,
  getAdminMemberId,
  resetMembersAndSections,
} from "./helpers";

const actor = vi.hoisted(() => ({ memberId: null as string | null }));
vi.mock("@/lib/current-member", async () => {
  const { getAdminMemberId: adminId } = await import("./helpers");
  return {
    getCurrentMember: async () => ({
      id: actor.memberId ?? (await adminId()),
    }),
  };
});
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

const ACTIVE_ROLE = discordRole("czlonkowie");
const NAME = "Test: zbiorcza zmiana";

function operationsOf(preview: AccessPreview, key = "discord") {
  const provider = preview.providers.find((entry) => entry.key === key);
  return (provider?.operations ?? [])
    .map(
      ({ kind, target, memberId }) =>
        `${preview.labels.members[memberId ?? ""]}: ${kind} ${target.id}`,
    )
    .toSorted();
}

function approve(preview: AccessPreview, apply = true): AccessApprovals {
  return Object.fromEntries(
    preview.providers.map((provider) => [
      provider.key,
      { apply, fingerprint: provider.fingerprint },
    ]),
  );
}

async function statusesOf(ids: string[]) {
  const rows = await db.query.member.findMany({
    where: inArray(member.id, ids),
  });
  return ids.map((id) => rows.find((row) => row.id === id)?.status);
}

async function removeRole() {
  const roles = await db.query.roleDefinition.findMany({
    where: eq(roleDefinition.name, NAME),
  });
  await db.delete(roleAssignment).where(
    inArray(
      roleAssignment.roleDefinitionId,
      roles.map(({ id }) => id),
    ),
  );
  await db.delete(roleDefinition).where(eq(roleDefinition.name, NAME));
  await db.delete(permissionGroup).where(eq(permissionGroup.name, NAME));
}

/** Someone who may edit members, but ranks far below the administrator. */
async function createEditor() {
  const id = await createTestMember("Opiekun", "active");
  const [group] = await db
    .insert(permissionGroup)
    .values({ name: NAME })
    .returning();
  await db.insert(permissionGrant).values({
    permissionGroupId: group.id,
    resource: "members",
    action: "write",
  });
  const [role] = await db
    .insert(roleDefinition)
    .values({ scope: "section", name: NAME })
    .returning();
  await db.insert(roleDefinitionPermissionGroup).values({
    roleDefinitionId: role.id,
    permissionGroupId: group.id,
  });
  await db
    .insert(roleAssignment)
    .values({ memberId: id, roleDefinitionId: role.id });
  return id;
}

describe("changing the status of several members", () => {
  let discord: FakeProvider;
  let github: FakeProvider;
  let annaId: string;
  let bartekId: string;
  let celinaId: string;
  let annaDiscord: string;
  let annaGithub: string;
  let celinaGithub: string;

  beforeEach(async () => {
    actor.memberId = null;
    await resetMembersAndSections();
    await removeRole();
    await resetAccessTables();
    discord = createFakeProvider("discord");
    github = createFakeProvider("github");
    registerAccessProvider(discord);
    registerAccessProvider(github);

    for (const target of [discord.root, ACTIVE_ROLE, github.root]) {
      await insertRule(target, {
        subjectType: "member_status",
        statuses: ["active"],
      });
    }
    annaId = await createTestMember("Anna", "active");
    bartekId = await createTestMember("Bartek", "active");
    celinaId = await createTestMember("Celina", "inactive");
    annaDiscord = await linkAccount(discord, annaId, "1", [
      discord.root,
      ACTIVE_ROLE,
    ]);
    annaGithub = await linkAccount(github, annaId, "11", [github.root]);
    await linkAccount(discord, bartekId, "2", [discord.root, ACTIVE_ROLE]);
    celinaGithub = await linkAccount(github, celinaId, "13", []);
  });

  afterEach(async () => {
    unregisterAccessProvider("discord");
    unregisterAccessProvider("github");
    await removeRole();
  });

  it("removes the access of everyone who stops being active", async () => {
    const ids = [annaId, bartekId, celinaId];
    const input = { memberIds: ids, status: "inactive" as const };
    const preview = await previewBulkMemberStatus(input);
    expect(operationsOf(preview)).toEqual([
      "Anna: remove_from_platform guild",
      "Bartek: remove_from_platform guild",
    ]);
    expect(operationsOf(preview, "github")).toEqual([
      "Anna: remove_from_platform Solvro",
    ]);
    await expect(statusesOf(ids)).resolves.toEqual([
      "active",
      "active",
      "inactive",
    ]);
    const before = await db.query.member.findFirst({
      where: eq(member.id, celinaId),
    });

    const result = await updateBulkMemberStatus(input, approve(preview));

    expect(result).toMatchObject({ changed: 2, unchanged: 1 });
    await expect(statusesOf(ids)).resolves.toEqual([
      "inactive",
      "inactive",
      "inactive",
    ]);
    await expect(membershipsOf(annaDiscord)).resolves.toEqual([]);
    await expect(membershipsOf(annaGithub)).resolves.toEqual([]);
    // Celina had the status already, so nothing about her was written.
    const after = await db.query.member.findFirst({
      where: eq(member.id, celinaId),
    });
    expect(after?.updatedAt).toEqual(before?.updatedAt);
  });

  it("invites everyone who becomes active", async () => {
    const newId = await createTestMember("Daria", "inactive");
    const input = {
      memberIds: [celinaId, newId, annaId],
      status: "active" as const,
    };
    const preview = await previewBulkMemberStatus(input);
    expect(operationsOf(preview)).toEqual([
      "Celina: invite guild",
      "Daria: invite guild",
    ]);
    expect(operationsOf(preview, "github")).toEqual(["Celina: invite Solvro"]);

    const result = await updateBulkMemberStatus(input, approve(preview));

    expect(result).toMatchObject({ changed: 2, unchanged: 1 });
    await expect(membershipsOf(celinaGithub)).resolves.toEqual([
      "github_org:Solvro:invited",
    ]);
    // A single-use link per person without a linked Discord account.
    const links = result.executions
      .flatMap(({ operations }) => operations)
      .filter(({ inviteUrl }) => inviteUrl !== null);
    expect(
      links
        .map(({ memberId }) => memberId ?? "")
        .toSorted((a, b) => a.localeCompare(b)),
    ).toEqual([celinaId, newId].toSorted((a, b) => a.localeCompare(b)));
  });

  it("leaves a discrepancy on an unchecked platform", async () => {
    const input = {
      memberIds: [annaId, bartekId],
      status: "inactive" as const,
    };
    const preview = await previewBulkMemberStatus(input);

    await updateBulkMemberStatus(input, {
      ...approve(preview),
      ...approve(
        {
          ...preview,
          providers: preview.providers.filter(({ key }) => key === "discord"),
        },
        false,
      ),
    });

    expect(discord.executed).toEqual([]);
    expect(github.executed).toHaveLength(1);
    await expect(statusesOf(input.memberIds)).resolves.toEqual([
      "inactive",
      "inactive",
    ]);
    const discrepancies = await getDiscrepancies({ memberId: bartekId });
    expect(discrepancies.map(({ kind }) => kind)).toContain("extra_access");
  });

  it("saves nothing when the preview is stale", async () => {
    const input = {
      memberIds: [annaId, bartekId],
      status: "inactive" as const,
    };
    const preview = await previewBulkMemberStatus(input);
    await linkAccount(github, bartekId, "12", [github.root]);

    await expect(
      updateBulkMemberStatus(input, approve(preview)),
    ).rejects.toThrow(STALE_PREVIEW_MESSAGE);

    await expect(statusesOf(input.memberIds)).resolves.toEqual([
      "active",
      "active",
    ]);
    expect([...discord.executed, ...github.executed]).toEqual([]);
  });

  it("keeps the statuses when a platform fails for some people", async () => {
    discord.respond = (operation) =>
      operation.account?.externalId === "2"
        ? { status: "failed", error: "Brak dostępu", retryable: false }
        : null;
    const input = {
      memberIds: [annaId, bartekId],
      status: "inactive" as const,
    };
    const preview = await previewBulkMemberStatus(input);

    const result = await updateBulkMemberStatus(input, approve(preview));

    await expect(statusesOf(input.memberIds)).resolves.toEqual([
      "inactive",
      "inactive",
    ]);
    const statuses = result.executions
      .filter(({ provider }) => provider === "discord")
      .flatMap(({ operations }) => operations)
      .map(({ memberId, status }) => [memberId, status]);
    expect(statuses).toEqual(
      expect.arrayContaining([
        [annaId, "succeeded"],
        [bartekId, "failed"],
      ]),
    );
  });

  it.each([
    ["with a platform", true],
    ["without a platform", false],
  ])(
    "refuses a person with higher permissions and saves nobody (%s)",
    async (_, configured) => {
      discord.configured = configured;
      github.configured = configured;
      const adminId = await getAdminMemberId();
      actor.memberId = await createEditor();
      const input = {
        memberIds: [annaId, adminId],
        status: "inactive" as const,
      };
      const admin = await db.query.member.findFirst({
        where: eq(member.id, adminId),
      });
      const message = `${HIGHER_BULK_MEMBERS_DENIED} ${admin?.fullName}.`;

      await expect(previewBulkMemberStatus(input)).rejects.toThrow(message);
      const error: unknown = await updateBulkMemberStatus(input).catch(
        (error_: unknown) => error_,
      );

      expect(describeActionError(error)).toEqual({
        title: "Brak uprawnień",
        description: message,
      });
      // Closes the diff dialog, so the selection can be corrected.
      expect(isRoleAuthorityError(error)).toBe(true);
      await expect(statusesOf(input.memberIds)).resolves.toEqual([
        "active",
        "active",
      ]);
    },
  );

  it("needs the permission to edit members", async () => {
    actor.memberId = await createMemberWithoutGrants();
    const input = { memberIds: [annaId], status: "inactive" as const };

    await expect(previewBulkMemberStatus(input)).rejects.toThrow(
      "Tylko zarząd",
    );
    await expect(updateBulkMemberStatus(input)).rejects.toThrow("Tylko zarząd");

    await expect(statusesOf([annaId])).resolves.toEqual(["active"]);
  });

  it("changes nobody when a selected person is gone", async () => {
    const input = {
      memberIds: [annaId, "nie-ma-takiej-osoby"],
      status: "inactive" as const,
    };

    await expect(updateBulkMemberStatus(input)).rejects.toThrow(
      "Nie znaleziono",
    );

    await expect(statusesOf([annaId])).resolves.toEqual(["active"]);
  });

  it("validates the size of the batch", async () => {
    await expect(
      updateBulkMemberStatus({ memberIds: [], status: "inactive" }),
    ).rejects.toThrow("Zaznacz co najmniej jedną osobę");
    await expect(
      updateBulkMemberStatus({
        memberIds: Array.from(
          { length: MEMBER_BULK_LIMIT + 1 },
          (_, index) => `${index}`,
        ),
        status: "inactive",
      }),
    ).rejects.toThrow(`najwyżej ${MEMBER_BULK_LIMIT}`);
  });
});
