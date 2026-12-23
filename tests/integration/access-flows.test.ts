import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  commitAccountLink,
  createAccessRule,
  previewAccountLink,
  previewCreateAccessRule,
} from "@/actions/access";
import type { Transaction } from "@/db";
import { db } from "@/db";
import {
  accessEvent,
  accessOperation,
  accessScan,
  accessTarget,
  externalMembership,
} from "@/db/schema/access";
import { member } from "@/db/schema/members";
import { project, team, teamMember } from "@/db/schema/projects";
import { getVisibleDiscrepancies } from "@/lib/access/discrepancies";
import { INVITE_LINK_EXPIRED_MESSAGE } from "@/lib/access/executor";
import { withProviderLock } from "@/lib/access/locks";
import {
  commitWithAccessChanges,
  previewAccessChanges,
} from "@/lib/access/operations";
import {
  registerAccessProvider,
  unregisterAccessProvider,
} from "@/lib/access/providers/registry";
import { setTargetDelegationRow } from "@/lib/access/rules";
import { runAccessWorker } from "@/lib/access/worker";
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

vi.mock("@/lib/current-member", () => ({
  getCurrentMember: async () => ({ id: await getAdminMemberId() }),
}));

vi.mock("next/cache", () => ({
  revalidatePath: vi.fn(),
}));

function activate(memberId: string) {
  return async (tx: Transaction) => {
    await tx
      .update(member)
      .set({ status: "active" })
      .where(eq(member.id, memberId));
  };
}

async function operationRows() {
  return db.query.accessOperation.findMany({
    orderBy: (table, { asc }) => [asc(table.position)],
  });
}

describe("access flows", () => {
  let provider: FakeProvider;
  let board: MemberPermissions;
  let sections: Record<string, string>;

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
  });

  afterEach(() => {
    unregisterAccessProvider(provider.key);
  });

  it("never creates invite links in the background", async () => {
    const memberId = await createTestMember("Nowy", "inactive");
    const preview = await previewAccessChanges(activate(memberId), {
      memberIds: [memberId],
      permissions: board,
    });
    const blocker = Promise.withResolvers<boolean>();
    const acquired = Promise.withResolvers<boolean>();
    const held = withProviderLock(provider.key, 0, async () => {
      acquired.resolve(true);
      await blocker.promise;
    });
    await acquired.promise;

    // The platform is busy: the request doesn't wait long, it queues.
    const { executions } = await commitWithAccessChanges(activate(memberId), {
      memberIds: [memberId],
      permissions: board,
      approved: {
        discord: { apply: true, fingerprint: preview.providers[0].fingerprint },
      },
      origin: "member.update",
    });
    blocker.resolve(true);
    await held;
    expect(executions[0].queued).toBe(true);
    expect(executions[0].operations.map(({ status }) => status)).toEqual([
      "pending",
    ]);

    await runAccessWorker();

    const [operation] = await operationRows();
    expect(operation).toMatchObject({
      status: "failed",
      lastError: INVITE_LINK_EXPIRED_MESSAGE,
    });
    expect(provider.executed).toEqual([]);
    const events = await db.select().from(accessEvent);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      operationId: operation.id,
      result: "error",
      detail: INVITE_LINK_EXPIRED_MESSAGE,
    });
  });

  it("retries the old account's cleanup after an account swap", async () => {
    const memberId = await createTestMember("Jan Kowalski", "active");
    const oldAccountId = await linkAccount(provider, memberId, "old", [
      provider.root,
    ]);
    const newAccount = {
      provider: "discord" as const,
      externalId: "100000000000000001",
      handle: "jan-nowy",
      displayName: null,
    };

    const preview = await previewAccountLink({ newAccount }, memberId);
    expect(
      preview.providers[0].operations.map(
        ({ kind, account }) => `${kind} ${account?.externalId}`,
      ),
    ).toEqual(["invite 100000000000000001", "remove_from_platform old"]);

    let failing = true;
    provider.respond = (operation) =>
      operation.kind === "remove_from_platform" && failing
        ? { status: "failed", error: "503", retryable: true, retryAfterMs: 0 }
        : null;
    const { executions } = await commitAccountLink({ newAccount }, memberId, {
      discord: { apply: true, fingerprint: preview.providers[0].fingerprint },
    });
    expect(
      executions[0].operations.map(({ kind, status }) => `${kind} ${status}`),
    ).toEqual(["invite succeeded", "remove_from_platform pending"]);

    failing = false;
    // Don't depend on the wall clock having moved past the retry time.
    await db
      .update(accessOperation)
      .set({ nextAttemptAt: new Date(Date.now() - 60_000) });
    await runAccessWorker();

    const [, removal] = await operationRows();
    expect(removal.status).toBe("succeeded");
    expect(await membershipsOf(oldAccountId)).toEqual([]);
  });

  it("skips a retry once the target is no longer delegated to the approver's project", async () => {
    const [projectRow] = await db
      .insert(project)
      .values({ name: "ToPWR", slug: `topwr-${Date.now()}` })
      .returning();
    const [teamRow] = await db
      .insert(team)
      .values({ projectId: projectRow.id, name: "Mobile" })
      .returning();
    const role = discordRole("topwr-mobile");
    await insertRule(role, { subjectType: "team", subjectId: teamRow.id });
    const memberId = await createTestMember("Jan Kowalski", "active");
    await linkAccount(provider, memberId, "1", [provider.root]);
    const developer = await db.query.roleDefinition.findFirst({
      where: (table, { eq: equals }) => equals(table.name, "programista"),
    });
    const join = async (tx: Transaction) => {
      await tx.insert(teamMember).values({
        teamId: teamRow.id,
        memberId,
        roleDefinitionId: developer?.id ?? "",
      });
    };
    const preview = await previewAccessChanges(join, {
      memberIds: [memberId],
      permissions: board,
    });
    expect(preview.providers[0].operations[0].requires).toBe(
      `project:${projectRow.id}`,
    );
    provider.respond = () => ({
      status: "failed",
      error: "503",
      retryable: true,
      retryAfterMs: 0,
    });
    await commitWithAccessChanges(join, {
      memberIds: [memberId],
      permissions: board,
      approved: {
        discord: { apply: true, fingerprint: preview.providers[0].fingerprint },
      },
      origin: "team.member",
    });

    const target = await db.query.accessTarget.findFirst({
      where: eq(accessTarget.externalId, role.id),
    });
    await setTargetDelegationRow(db, target?.id ?? "", true, null);
    provider.respond = () => null;
    await runAccessWorker();

    const [operation] = await operationRows();
    expect(operation.status).toBe("skipped");
  });

  it("refreshes the touched accounts after a batch", async () => {
    const memberId = await createTestMember("Jan Kowalski", "inactive");
    await linkAccount(provider, memberId, "1", []);
    const preview = await previewAccessChanges(activate(memberId), {
      memberIds: [memberId],
      permissions: board,
    });
    await commitWithAccessChanges(activate(memberId), {
      memberIds: [memberId],
      permissions: board,
      approved: {
        discord: { apply: true, fingerprint: preview.providers[0].fingerprint },
      },
      origin: "member.update",
    });
    const scans = await db.query.accessScan.findMany({
      where: eq(accessScan.kind, "member"),
    });
    expect(scans.map(({ status }) => status)).toEqual(["succeeded"]);
  });

  it("previews and applies a new rule for every member it affects", async () => {
    const first = await createTestMember("Pierwsza", "active", [
      sections.Backend,
    ]);
    const second = await createTestMember("Drugi", "active", [
      sections.Backend,
    ]);
    await linkAccount(provider, first, "1", [provider.root]);
    await linkAccount(provider, second, "2", [provider.root]);
    await db.insert(accessTarget).values({
      provider: "discord",
      kind: "discord_role",
      externalId: "backend",
      label: "Backend",
      seenAt: new Date(),
    });
    const input = {
      provider: "discord" as const,
      subjectType: "section" as const,
      subjectId: sections.Backend,
      statuses: [],
      targetKind: "discord_role" as const,
      targetId: "backend",
      targetLabel: "Backend",
      accessLevel: "",
    };

    const preview = await previewCreateAccessRule(input);
    expect(
      preview.providers[0].operations
        .map(({ memberId }) => memberId ?? "")
        .toSorted((a, b) => a.localeCompare(b)),
    ).toEqual([first, second].toSorted((a, b) => a.localeCompare(b)));

    const { executions } = await createAccessRule(input, {
      discord: { apply: true, fingerprint: preview.providers[0].fingerprint },
    });
    expect(executions[0].operations.map(({ status }) => status)).toEqual([
      "succeeded",
      "succeeded",
    ]);
  });

  it("refuses a guild rule pointing at another guild", async () => {
    await expect(
      createAccessRule({
        provider: "discord",
        subjectType: "member_status",
        subjectId: "",
        statuses: ["active"],
        targetKind: "discord_guild",
        targetId: "another-guild",
        targetLabel: "Inny serwer",
        accessLevel: "",
      }),
    ).rejects.toThrow(
      "Reguła musi wskazywać serwer lub organizację skonfigurowaną w HRowniku.",
    );
  });

  it("shows each person only the discrepancies they may see", async () => {
    const [projectRow] = await db
      .insert(project)
      .values({ name: "ToPWR", slug: `topwr-v-${Date.now()}` })
      .returning();
    const [teamRow] = await db
      .insert(team)
      .values({ projectId: projectRow.id, name: "Mobile" })
      .returning();
    await insertRule(discordRole("topwr-mobile"), {
      subjectType: "team",
      subjectId: teamRow.id,
    });
    const memberId = await createTestMember("Jan Kowalski", "active");
    const otherId = await createTestMember("Anna Nowak", "active");
    await linkAccount(provider, memberId, "1", [provider.root]);
    await linkAccount(provider, null, "stranger", [provider.root]);
    const developer = await db.query.roleDefinition.findFirst({
      where: (table, { eq: equals }) => equals(table.name, "programista"),
    });
    await db.insert(teamMember).values({
      teamId: teamRow.id,
      memberId,
      roleDefinitionId: developer?.id ?? "",
    });

    const kinds = async (permissions: MemberPermissions) => {
      const visible = await getVisibleDiscrepancies(permissions);
      return visible
        .map(
          ({ kind, memberId: owner }) =>
            `${kind} ${owner === memberId ? "jan" : owner === otherId ? "anna" : "-"}`,
        )
        .toSorted();
    };

    expect(await kinds(board)).toEqual([
      "missing_access jan",
      // The seeded administrator.
      "missing_identity -",
      "missing_identity anna",
      "unknown_account -",
    ]);
    const leader: MemberPermissions = {
      memberId: "leader",
      grants: new Set(),
      leadProjectIds: [projectRow.id],
    };
    expect(await kinds(leader)).toEqual(["missing_access jan"]);
    const anna: MemberPermissions = {
      memberId: otherId,
      grants: new Set(),
      leadProjectIds: [],
    };
    expect(await kinds(anna)).toEqual(["missing_identity anna"]);
  });
});

describe("provider operation context", () => {
  let github: FakeProvider;
  let board: MemberPermissions;

  beforeEach(async () => {
    await resetMembersAndSections();
    await resetAccessTables();
    github = createFakeProvider("github");
    registerAccessProvider(github);
    board = await getMemberPermissions(await getAdminMemberId());
    await insertRule(github.root, {
      subjectType: "member_status",
      statuses: ["active"],
    });
    await insertRule(
      { provider: "github", kind: "github_team", id: "kn-solvro" },
      { subjectType: "member_status", statuses: ["active"], level: "member" },
    );
  });

  afterEach(() => {
    unregisterAccessProvider(github.key);
  });

  it("hands over the actual membership and records side effects on other targets", async () => {
    const memberId = await createTestMember("Jan Kowalski", "inactive");
    const accountId = await linkAccount(github, memberId, "g1", []);
    await db.insert(externalMembership).values({
      externalAccountId: accountId,
      provider: "github",
      targetKind: "github_org",
      targetId: "Solvro",
      state: "invite_failed",
      externalRef: "invitation-42",
      seenVia: "scan",
    });
    // The fake platform ignores `respond`ed operations, so keep the
    // follow-up scan from overwriting what the executor recorded.
    github.scanError = new Error("refresh unavailable");
    const seen: (string | null)[] = [];
    github.respond = (operation) => {
      seen.push(operation.actual?.externalRef ?? null);
      return operation.kind === "add"
        ? {
            status: "succeeded",
            membership: { state: "invited" },
            memberships: [
              { target: github.root, update: { state: "invited" } },
            ],
          }
        : { status: "succeeded" };
    };

    const preview = await previewAccessChanges(activate(memberId), {
      memberIds: [memberId],
      permissions: board,
    });
    await commitWithAccessChanges(activate(memberId), {
      memberIds: [memberId],
      permissions: board,
      approved: {
        github: { apply: true, fingerprint: preview.providers[0].fingerprint },
      },
      origin: "member.update",
    });

    expect(seen).toEqual(["invitation-42", null]);
    expect(github.executed.map(({ kind }) => kind)).toEqual(["invite", "add"]);
    const rows = await db.query.externalMembership.findMany({
      where: (table, { eq: equals }) =>
        equals(table.externalAccountId, accountId),
    });
    expect(
      rows.find(({ targetKind }) => targetKind === "github_team")?.state,
    ).toBe("invited");
  });
});
