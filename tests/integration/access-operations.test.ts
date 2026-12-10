import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { Transaction } from "@/db";
import { db } from "@/db";
import {
  accessEvent,
  accessOperation,
  accessOperationBatch,
  externalAccount,
  externalMembership,
} from "@/db/schema/access";
import { member } from "@/db/schema/members";
import type { AccessApprovals } from "@/lib/access/operations";
import {
  STALE_PREVIEW_MESSAGE,
  commitWithAccessChanges,
  previewAccessChanges,
} from "@/lib/access/operations";
import {
  registerAccessProvider,
  unregisterAccessProvider,
} from "@/lib/access/providers/registry";
import type { MemberPermissions } from "@/lib/permissions";
import { getMemberPermissions } from "@/lib/permissions";

import { discordRole } from "../fixtures/access";
import type { FakeProvider } from "../fixtures/fake-access-provider";
import {
  createFakeProvider,
  scannedMembership,
} from "../fixtures/fake-access-provider";
import {
  createTestMember,
  insertRule,
  linkAccount,
  membershipsOf,
  resetAccessTables,
} from "./access-helpers";
import { getAdminMemberId, resetMembersAndSections } from "./helpers";

const HONORARY_ROLE = discordRole("honorowi");

async function statusOf(id: string) {
  const row = await db.query.member.findFirst({ where: eq(member.id, id) });
  return row?.status;
}

async function createMember(tx: Transaction) {
  const [created] = await tx
    .insert(member)
    .values({ fullName: "Nowa Osoba", status: "new" })
    .returning();
  return created;
}
const BACKEND_ROLE = discordRole("backend");

describe("previewAccessChanges / commitWithAccessChanges", () => {
  let provider: FakeProvider;
  let board: MemberPermissions;
  let memberId: string;
  let accountId: string;

  const setStatus =
    (status: "active" | "honorary" | "inactive") => async (tx: Transaction) => {
      await tx.update(member).set({ status }).where(eq(member.id, memberId));
    };

  beforeEach(async () => {
    const sections = await resetMembersAndSections();
    await resetAccessTables();
    provider = createFakeProvider("discord");
    registerAccessProvider(provider);
    board = await getMemberPermissions(await getAdminMemberId());

    await insertRule(provider.root, {
      subjectType: "member_status",
      statuses: ["new", "active", "honorary"],
    });
    await insertRule(HONORARY_ROLE, {
      subjectType: "member_status",
      statuses: ["honorary"],
    });
    await insertRule(BACKEND_ROLE, {
      subjectType: "section",
      subjectId: sections.Backend,
    });
    memberId = await createTestMember("Jan Kowalski", "active", [
      sections.Backend,
    ]);
    accountId = await linkAccount(provider, memberId, "1", [
      provider.root,
      BACKEND_ROLE,
    ]);
  });

  afterEach(() => {
    unregisterAccessProvider(provider.key);
  });

  it("previews the diff without keeping the mutation", async () => {
    const preview = await previewAccessChanges(setStatus("honorary"), {
      memberIds: [memberId],
      permissions: board,
    });

    expect(await statusOf(memberId)).toBe("active");
    expect(preview.providers).toHaveLength(1);
    const [discord] = preview.providers;
    expect(discord).toMatchObject({
      key: "discord",
      configured: true,
      blocked: [],
      applyByDefault: true,
    });
    expect(
      discord.operations.map(({ kind, target }) => `${kind} ${target.id}`),
    ).toEqual(["add honorowi"]);
    expect(discord.operations[0].reasons).toEqual(["status: honorowy"]);
  });

  it("commits the approved diff and executes it", async () => {
    const preview = await previewAccessChanges(setStatus("honorary"), {
      memberIds: [memberId],
      permissions: board,
    });
    const approved: AccessApprovals = {
      discord: { apply: true, fingerprint: preview.providers[0].fingerprint },
    };

    const { executions } = await commitWithAccessChanges(
      setStatus("honorary"),
      {
        memberIds: [memberId],
        permissions: board,
        approved,
        origin: "member.update",
      },
    );

    expect(await statusOf(memberId)).toBe("honorary");
    expect(executions).toHaveLength(1);
    expect(
      executions[0].operations.map(({ kind, status }) => `${kind} ${status}`),
    ).toEqual(["add succeeded"]);
    expect(provider.executed.map(({ kind }) => kind)).toEqual(["add"]);
    expect(await membershipsOf(accountId)).toContain(
      "discord_role:honorowi:member",
    );

    const batch = await db.query.accessOperationBatch.findFirst({
      where: eq(accessOperationBatch.id, executions[0].batchId),
      with: { operations: true },
    });
    expect(batch).toMatchObject({
      origin: "member.update",
      status: "completed",
      createdByMemberId: board.memberId,
    });
    expect(batch?.subjectSnapshot[memberId]?.fullName).toBe("Jan Kowalski");
    const events = await db.query.accessEvent.findMany({
      where: eq(accessEvent.memberId, memberId),
    });
    expect(events.map(({ action, result }) => `${action} ${result}`)).toEqual([
      "add ok",
    ]);
  });

  it("only changes HRownik when the platform is unchecked", async () => {
    const preview = await previewAccessChanges(setStatus("honorary"), {
      memberIds: [memberId],
      permissions: board,
    });
    const { executions } = await commitWithAccessChanges(
      setStatus("honorary"),
      {
        memberIds: [memberId],
        permissions: board,
        approved: {
          discord: {
            apply: false,
            fingerprint: preview.providers[0].fingerprint,
          },
        },
        origin: "member.update",
      },
    );

    expect(await statusOf(memberId)).toBe("honorary");
    expect(executions).toEqual([]);
    expect(provider.executed).toEqual([]);
    expect(await db.query.accessOperation.findMany()).toEqual([]);
  });

  it("rejects a stale preview and rolls the mutation back", async () => {
    const preview = await previewAccessChanges(setStatus("honorary"), {
      memberIds: [memberId],
      permissions: board,
    });
    // Someone grants the role on Discord and a scan sees it.
    provider.platform.memberships.push(scannedMembership("1", HONORARY_ROLE));
    await db.insert(externalMembership).values({
      externalAccountId: accountId,
      provider: "discord",
      targetKind: "discord_role",
      targetId: HONORARY_ROLE.id,
      state: "member",
      seenVia: "scan",
    });

    await expect(
      commitWithAccessChanges(setStatus("honorary"), {
        memberIds: [memberId],
        permissions: board,
        approved: {
          discord: {
            apply: true,
            fingerprint: preview.providers[0].fingerprint,
          },
        },
        origin: "member.update",
      }),
    ).rejects.toThrow(STALE_PREVIEW_MESSAGE);
    expect(await statusOf(memberId)).toBe("active");
    expect(await db.query.accessOperationBatch.findMany()).toEqual([]);
  });

  it("blocks operations the actor may not apply", async () => {
    const leader: MemberPermissions = {
      memberId: board.memberId,
      grants: new Set(["members:write"]),
      leadProjectIds: ["some-project"],
    };
    const preview = await previewAccessChanges(setStatus("honorary"), {
      memberIds: [memberId],
      permissions: leader,
    });
    const [discord] = preview.providers;
    expect(discord.operations).toEqual([]);
    expect(discord.applyByDefault).toBe(false);
    expect(discord.blocked.map(({ reason }) => reason)).toEqual([
      "unauthorized",
    ]);

    const { executions } = await commitWithAccessChanges(
      setStatus("honorary"),
      {
        memberIds: [memberId],
        permissions: leader,
        approved: {
          discord: { apply: true, fingerprint: discord.fingerprint },
        },
        origin: "member.update",
      },
    );
    expect(await statusOf(memberId)).toBe("honorary");
    expect(executions).toEqual([]);
  });

  it("supports members created by the mutation and hands out the invite link once", async () => {
    const create = createMember;
    const scope = {
      createdMemberIds: (created: { id: string }) => [created.id],
    };

    const preview = await previewAccessChanges(create, {
      ...scope,
      permissions: board,
    });
    const [discord] = preview.providers;
    // No account to link yet, but Discord can still create an invite link.
    expect(
      discord.operations.map(({ kind, account }) => [kind, account]),
    ).toEqual([["invite", null]]);
    expect(await db.query.member.findMany()).toHaveLength(2);

    const { result, executions } = await commitWithAccessChanges(create, {
      ...scope,
      permissions: board,
      approved: { discord: { apply: true, fingerprint: discord.fingerprint } },
      origin: "member.create",
    });

    const [operation] = executions[0].operations;
    expect(operation.status).toBe("succeeded");
    expect(operation.inviteUrl).toMatch(/^https:\/\/discord\.gg\//);
    expect(operation.memberId).toBe(result.id);
    const stored = await db.query.accessOperation.findFirst({
      where: eq(accessOperation.id, operation.id),
    });
    const events = await db.query.accessEvent.findMany();
    expect(JSON.stringify([stored, events])).not.toContain("discord.gg");
  });

  it("keeps an approved cleanup readable after the member is deleted", async () => {
    const remove = async (tx: Transaction) => {
      await tx.delete(member).where(eq(member.id, memberId));
    };
    const preview = await previewAccessChanges(remove, {
      memberIds: [memberId],
      permissions: board,
    });
    const [discord] = preview.providers;
    expect(discord.operations.map(({ kind }) => kind)).toEqual([
      "remove_from_platform",
    ]);

    provider.respond = () => ({
      status: "failed",
      error: "Discord API 503",
      retryable: true,
      retryAfterMs: 60_000,
    });
    const { executions } = await commitWithAccessChanges(remove, {
      memberIds: [memberId],
      permissions: board,
      approved: { discord: { apply: true, fingerprint: discord.fingerprint } },
      origin: "member.delete",
    });

    expect(
      await db.query.member.findFirst({ where: eq(member.id, memberId) }),
    ).toBeUndefined();
    const [operation] = executions[0].operations;
    expect(operation).toMatchObject({ status: "pending", memberId: null });

    const stored = await db.query.accessOperation.findFirst({
      where: eq(accessOperation.id, operation.id),
      with: { batch: true },
    });
    expect(stored?.payload.memberName).toBe("Jan Kowalski");
    expect(stored?.accountSnapshot).toMatchObject({
      accountId,
      externalId: "1",
      handle: "user-1",
    });
    expect(stored?.batch.subjectSnapshot[memberId]).toMatchObject({
      fullName: "Jan Kowalski",
      accounts: [{ externalId: "1" }],
    });
    // The account stays in the inventory as an unknown account.
    const account = await db.query.externalAccount.findFirst({
      where: eq(externalAccount.id, accountId),
    });
    expect(account).toMatchObject({ memberId: null, disposition: "unmatched" });
  });
});
