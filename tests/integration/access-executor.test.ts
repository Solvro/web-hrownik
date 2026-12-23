import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Transaction } from "@/db";
import { db } from "@/db";
import { accessEvent, accessOperation } from "@/db/schema/access";
import { member } from "@/db/schema/members";
import { roleAssignment } from "@/db/schema/roles";
import { MAX_OPERATION_ATTEMPTS, executeBatch } from "@/lib/access/executor";
import {
  commitWithAccessChanges,
  previewAccessChanges,
} from "@/lib/access/operations";
import {
  registerAccessProvider,
  unregisterAccessProvider,
} from "@/lib/access/providers/registry";
import { runAccessWorker } from "@/lib/access/worker";
import { getSectionMemberRole } from "@/lib/members/create-member";
import type { MemberPermissions } from "@/lib/permissions";
import { getMemberPermissions } from "@/lib/permissions";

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
import { getAdminMemberId, resetMembersAndSections } from "./helpers";

const ROLE_A = discordRole("a");
const ROLE_B = discordRole("b");

async function operationsOf(batchId: string) {
  return db.query.accessOperation.findMany({
    where: eq(accessOperation.batchId, batchId),
    orderBy: (table, { asc }) => [asc(table.position)],
  });
}

describe("executeBatch and the worker", () => {
  let provider: FakeProvider;
  let board: MemberPermissions;
  let memberId: string;
  let accountId: string;
  let sections: Record<string, string>;

  /** Approves and commits joining two sections, each mapped to a role. */
  async function joinSections() {
    const join = async (tx: Transaction) => {
      const role = await getSectionMemberRole(tx);
      await tx.insert(roleAssignment).values([
        { memberId, roleDefinitionId: role.id, sectionId: sections.Backend },
        { memberId, roleDefinitionId: role.id, sectionId: sections.Frontend },
      ]);
    };
    const preview = await previewAccessChanges(join, {
      memberIds: [memberId],
      permissions: board,
    });
    const { executions } = await commitWithAccessChanges(join, {
      memberIds: [memberId],
      permissions: board,
      approved: {
        discord: { apply: true, fingerprint: preview.providers[0].fingerprint },
      },
      origin: "test",
    });
    return executions[0];
  }

  beforeEach(async () => {
    sections = await resetMembersAndSections();
    await resetAccessTables();
    provider = createFakeProvider("discord");
    registerAccessProvider(provider);
    board = await getMemberPermissions(await getAdminMemberId());

    await insertRule(provider.root, {
      subjectType: "member_status",
      statuses: ["active"],
    });
    await insertRule(ROLE_A, {
      subjectType: "section",
      subjectId: sections.Backend,
    });
    await insertRule(ROLE_B, {
      subjectType: "section",
      subjectId: sections.Frontend,
    });
    memberId = await createTestMember("Jan Kowalski", "active");
    accountId = await linkAccount(provider, memberId, "1", [provider.root]);
  });

  afterEach(() => {
    unregisterAccessProvider(provider.key);
  });

  it("keeps going after a failed operation and records both outcomes", async () => {
    provider.respond = (operation) =>
      operation.target.id === "a"
        ? { status: "failed", error: "Missing Permissions", retryable: false }
        : null;

    const execution = await joinSections();

    expect(
      execution.operations.map(
        ({ target, status }) => `${target.id} ${status}`,
      ),
    ).toEqual(["a failed", "b succeeded"]);
    expect(execution.operations[0].error).toBe("Missing Permissions");
    expect(await membershipsOf(accountId)).toEqual([
      "discord_guild:guild:member",
      "discord_role:b:member",
    ]);
    const events = await db.query.accessEvent.findMany({
      where: eq(accessEvent.externalAccountId, accountId),
    });
    expect(
      events.map(({ targetId, result, detail }) => [targetId, result, detail]),
    ).toEqual(
      expect.arrayContaining([
        ["a", "error", "Missing Permissions"],
        ["b", "ok", null],
      ]),
    );
  });

  it("applies membership updates reported by a failed operation", async () => {
    provider.respond = () => ({
      status: "failed",
      error: "Konto nie jest już na serwerze.",
      retryable: false,
      // Leaving the guild takes every role with it.
      memberships: [{ target: provider.root, update: null }],
    });

    const execution = await joinSections();

    expect(execution.operations.map(({ status }) => status)).toEqual([
      "failed",
      "failed",
    ]);
    expect(await membershipsOf(accountId)).toEqual([]);
  });

  it("retries a rate-limited operation from the worker", async () => {
    let limited = true;
    provider.respond = (operation) =>
      operation.target.id === "a" && limited
        ? { status: "failed", error: "429", retryable: true, retryAfterMs: 0 }
        : null;

    const execution = await joinSections();
    expect(execution.operations.map(({ status }) => status)).toEqual([
      "pending",
      "succeeded",
    ]);

    limited = false;
    const summary = await runAccessWorker();

    expect(summary.batches).toBe(1);
    const operations = await operationsOf(execution.batchId);
    expect(
      operations.map(({ status, attempts }) => [status, attempts]),
    ).toEqual([
      ["succeeded", 2],
      ["succeeded", 1],
    ]);
    expect(await membershipsOf(accountId)).toContain("discord_role:a:member");
  });

  it("skips a retry that is no longer justified", async () => {
    provider.respond = (operation) =>
      operation.target.id === "a"
        ? { status: "failed", error: "503", retryable: true, retryAfterMs: 0 }
        : null;
    const execution = await joinSections();

    // The member left the server's rules in the meantime.
    await db
      .update(member)
      .set({ status: "inactive" })
      .where(eq(member.id, memberId));
    provider.respond = () => null;
    await runAccessWorker();

    const [operation] = await operationsOf(execution.batchId);
    expect(operation.status).toBe("skipped");
    expect(operation.lastError).toBe("Operacja nie jest już potrzebna.");
    expect(
      provider.executed.filter(({ target }) => target.id === "a"),
    ).toHaveLength(1);
  });

  it("does not run operations before their retry time", async () => {
    provider.respond = (operation) =>
      operation.target.id === "a"
        ? {
            status: "failed",
            error: "429",
            retryable: true,
            retryAfterMs: 60_000,
          }
        : null;
    const execution = await joinSections();
    provider.respond = () => null;

    await runAccessWorker();

    const [operation] = await operationsOf(execution.batchId);
    expect(operation.status).toBe("pending");
    expect(operation.nextAttemptAt?.getTime()).toBeGreaterThan(Date.now());
  });

  it("gives up after the maximum number of attempts", async () => {
    provider.respond = (operation) =>
      operation.target.id === "a"
        ? { status: "failed", error: "503", retryable: true, retryAfterMs: 0 }
        : null;
    const execution = await joinSections();
    for (let attempt = 1; attempt < MAX_OPERATION_ATTEMPTS; attempt += 1) {
      await runAccessWorker();
    }

    const [operation] = await operationsOf(execution.batchId);
    expect(operation).toMatchObject({
      status: "failed",
      attempts: MAX_OPERATION_ATTEMPTS,
    });
    expect(await runAccessWorker()).toEqual({ batches: 0, operations: {} });
  });

  it("resumes operations interrupted mid-way", async () => {
    provider.respond = () => ({
      status: "failed",
      error: "boom",
      retryable: true,
      retryAfterMs: 60_000,
    });
    const execution = await joinSections();
    // Simulate a crash while the first operation was running.
    await db
      .update(accessOperation)
      .set({ status: "running", updatedAt: new Date(Date.now() - 3_600_000) })
      .where(eq(accessOperation.batchId, execution.batchId));
    provider.respond = () => null;

    await runAccessWorker();

    const operations = await operationsOf(execution.batchId);
    expect(operations.map(({ status }) => status)).toEqual([
      "succeeded",
      "succeeded",
    ]);
  });

  it("short-circuits operations already applied on the platform", async () => {
    provider.readLiveState = vi.fn().mockResolvedValue("applied");
    const execution = await joinSections();
    expect(execution.operations.map(({ status }) => status)).toEqual([
      "succeeded",
      "succeeded",
    ]);
    expect(provider.executed).toEqual([]);
  });

  it("leaves the batch pending when the provider is unavailable", async () => {
    provider.respond = () => ({
      status: "failed",
      error: "x",
      retryable: true,
      retryAfterMs: 0,
    });
    const execution = await joinSections();
    provider.configured = false;
    provider.respond = () => null;

    const result = await executeBatch(execution.batchId);

    expect(result.operations.map(({ status }) => status)).toEqual([
      "pending",
      "pending",
    ]);
  });

  it("never throws for an unknown batch", async () => {
    expect(await executeBatch("missing")).toEqual({
      batchId: "missing",
      provider: null,
      queued: false,
      operations: [],
    });
  });
});
