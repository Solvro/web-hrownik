import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { createMember, previewCreateMember } from "@/actions/members";
import type { Transaction } from "@/db";
import { db } from "@/db";
import {
  accessEvent,
  accessOperation,
  accessRule,
  externalAccount,
  externalMembership,
} from "@/db/schema/access";
import { member } from "@/db/schema/members";
import { project, team, teamMember } from "@/db/schema/projects";
import { getDiscrepancies } from "@/lib/access/discrepancies";
import type { AccessPreview } from "@/lib/access/operations";
import {
  STALE_PREVIEW_MESSAGE,
  commitWithAccessChanges,
  previewAccessChanges,
} from "@/lib/access/operations";
import { setTargetDelegationRow } from "@/lib/access/rules";
import { runAccessWorker } from "@/lib/access/worker";
import {
  DiscordApiError,
  DiscordErrorCode,
  DiscordRateLimitError,
} from "@/lib/integrations/discord";
import { DiscordPermission } from "@/lib/integrations/discord-permissions";
import type { MemberPermissions } from "@/lib/permissions";
import { getMemberPermissions } from "@/lib/permissions";
import type { MemberStatus } from "@/lib/schemas/members";

import {
  GUILD_ID,
  addMember,
  addRole,
  failNext,
  fakeGuild,
  resetFakeGuild,
  rolesOf,
  setRoles,
  snowflake,
  updateRole,
} from "../fixtures/fake-discord-guild";
import {
  createTestMember,
  insertRule,
  membershipsOf,
  resetAccessTables,
} from "./access-helpers";
import { joinAndLink, scanDiscord } from "./discord-helpers";
import { getAdminMemberId, resetMembersAndSections } from "./helpers";

vi.mock("@/lib/integrations/discord", async (importOriginal) => {
  const { createDiscordMock } = await import("../fixtures/fake-discord-guild");
  return createDiscordMock(
    await importOriginal<typeof import("@/lib/integrations/discord")>(),
  );
});

vi.mock("@/lib/current-member", () => ({
  getCurrentMember: async () => ({ id: await getAdminMemberId() }),
}));

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

const FRONTEND = snowflake(200);
const BACKEND = snowflake(201);
const HONORARY = snowflake(210);
const TOPWR_MOBILE = snowflake(220);
const roleName = new Map([
  [FRONTEND, "Frontend"],
  [BACKEND, "Backend"],
  [HONORARY, "Honorowi"],
  [TOPWR_MOBILE, "ToPWR Mobile"],
  [GUILD_ID, "serwer"],
]);

const guild = {
  provider: "discord",
  kind: "discord_guild",
  id: GUILD_ID,
} as const;
const role = (id: string) =>
  ({ provider: "discord", kind: "discord_role", id }) as const;

function setStatus(memberId: string, status: MemberStatus) {
  return async (tx: Transaction) => {
    await tx.update(member).set({ status }).where(eq(member.id, memberId));
  };
}

async function noChange(tx: Transaction) {
  await tx.update(member).set({ updatedAt: new Date() });
}

async function janMemberships() {
  const account = await db.query.externalAccount.findFirst({
    where: eq(externalAccount.externalId, snowflake(100)),
  });
  return db
    .select()
    .from(externalMembership)
    .where(eq(externalMembership.externalAccountId, account?.id ?? ""));
}

async function backdate() {
  await db
    .update(accessOperation)
    .set({ nextAttemptAt: new Date(Date.now() - 1000) });
}

function summary(preview: AccessPreview): string[] {
  return preview.providers.flatMap(({ operations }) =>
    operations.map(
      ({ kind, target }) => `${kind} ${roleName.get(target.id) ?? target.id}`,
    ),
  );
}

describe("discord flows", () => {
  let board: MemberPermissions;
  let sections: Record<string, string>;

  async function preview(
    mutate: (tx: Transaction) => Promise<unknown>,
    memberIds: string[],
    permissions = board,
  ) {
    return previewAccessChanges(mutate, { memberIds, permissions });
  }

  async function commit(
    mutate: (tx: Transaction) => Promise<unknown>,
    memberIds: string[],
    options: { permissions?: MemberPermissions; apply?: boolean } = {},
  ) {
    const permissions = options.permissions ?? board;
    const planned = await preview(mutate, memberIds, permissions);
    return commitWithAccessChanges(mutate, {
      memberIds,
      permissions,
      approved: Object.fromEntries(
        planned.providers.map(({ key, fingerprint }) => [
          key,
          { apply: options.apply ?? true, fingerprint },
        ]),
      ),
      origin: "member.update",
    });
  }

  beforeEach(async () => {
    sections = await resetMembersAndSections();
    await resetAccessTables();
    resetFakeGuild();
    board = await getMemberPermissions(await getAdminMemberId());
    addRole(FRONTEND, "Frontend");
    addRole(BACKEND, "Backend");
    addRole(HONORARY, "Honorowi");

    await insertRule(guild, {
      subjectType: "member_status",
      statuses: ["new", "active", "honorary"],
    });
    await insertRule(role(HONORARY), {
      subjectType: "member_status",
      statuses: ["honorary"],
    });
    await insertRule(role(BACKEND), {
      subjectType: "section",
      subjectId: sections.Backend,
    });
    await scanDiscord();
  });

  describe("honorary members (#216)", () => {
    it("adds the honorary role when a member becomes honorary", async () => {
      const memberId = await createTestMember("Jan Kowalski", "active", [
        sections.Backend,
      ]);
      await joinAndLink(memberId, 100, "jan", [BACKEND]);

      const planned = await preview(setStatus(memberId, "honorary"), [
        memberId,
      ]);

      expect(summary(planned)).toEqual(["add Honorowi"]);
      expect(planned.providers[0].operations[0].reasons).toEqual([
        "status: honorowy",
      ]);
    });

    it("takes the role away when a member stops being honorary", async () => {
      const memberId = await createTestMember("Jan Kowalski", "honorary", [
        sections.Backend,
      ]);
      await joinAndLink(memberId, 100, "jan", [BACKEND, HONORARY]);

      const planned = await preview(setStatus(memberId, "active"), [memberId]);

      expect(summary(planned)).toEqual(["remove Honorowi"]);
    });

    it("removes a member from the server who goes inactive after being honorary", async () => {
      const memberId = await createTestMember("Jan Kowalski", "honorary");
      await joinAndLink(memberId, 100, "jan", [HONORARY]);

      const planned = await preview(setStatus(memberId, "inactive"), [
        memberId,
      ]);

      expect(summary(planned)).toContain("remove_from_platform serwer");
    });

    it("keeps an already honorary member in sync without suggestions", async () => {
      const memberId = await createTestMember("Jan Kowalski", "honorary");
      await joinAndLink(memberId, 100, "jan", [HONORARY]);

      const planned = await preview(noChange, [memberId]);

      expect(summary(planned)).toEqual([]);
      const discrepancies = await getDiscrepancies({ memberId });
      expect(discrepancies).toEqual([]);
    });

    it("flags an honorary member who lacks the role", async () => {
      const memberId = await createTestMember("Jan Kowalski", "honorary");
      await joinAndLink(memberId, 100, "jan");

      const discrepancies = await getDiscrepancies({ memberId });

      expect(
        discrepancies.map(
          ({ kind, target }) => `${kind} ${roleName.get(target?.id ?? "")}`,
        ),
      ).toEqual(["missing_access Honorowi"]);
    });

    it("keeps a role that another reason still justifies", async () => {
      await insertRule(role(BACKEND), {
        subjectType: "member_status",
        statuses: ["honorary"],
      });
      const bySection = await createTestMember("Jan Kowalski", "honorary", [
        sections.Backend,
      ]);
      const onlyHonorary = await createTestMember("Anna Nowak", "honorary");
      await joinAndLink(bySection, 100, "jan", [BACKEND, HONORARY]);
      await joinAndLink(onlyHonorary, 101, "anna", [BACKEND, HONORARY]);

      const both = await preview(
        async (tx) => {
          await setStatus(bySection, "active")(tx);
          await setStatus(onlyHonorary, "active")(tx);
        },
        [bySection, onlyHonorary],
      );

      // Jan still works in the Backend section, Anna has no other reason.
      expect(
        both.providers[0].operations
          .map(
            ({ kind, target, account }) =>
              `${kind} ${roleName.get(target.id)} ${account?.handle}`,
          )
          .toSorted(),
      ).toEqual([
        "remove Backend anna",
        "remove Honorowi anna",
        "remove Honorowi jan",
      ]);
    });
  });

  describe("applying a diff", () => {
    it("changes Discord when the platform stays checked", async () => {
      const memberId = await createTestMember("Jan Kowalski", "active", [
        sections.Backend,
      ]);
      const accountId = await joinAndLink(memberId, 100, "jan", [BACKEND]);

      const { executions } = await commit(setStatus(memberId, "honorary"), [
        memberId,
      ]);

      expect(executions[0].operations.map(({ status }) => status)).toEqual([
        "succeeded",
      ]);
      expect(rolesOf(snowflake(100))).toContain(HONORARY);
      expect(await membershipsOf(accountId)).toContain(
        `discord_role:${HONORARY}:member`,
      );
      expect(fakeGuild.calls).toEqual([
        `add_role ${snowflake(100)} ${HONORARY}`,
      ]);
      const events = await db.query.accessEvent.findMany({
        where: eq(accessEvent.action, "add"),
      });
      expect(events).toMatchObject([{ result: "ok", targetId: HONORARY }]);
    });

    it("only changes HRownik when the platform is unchecked", async () => {
      const memberId = await createTestMember("Jan Kowalski", "active");
      await joinAndLink(memberId, 100, "jan");

      const { executions } = await commit(
        setStatus(memberId, "honorary"),
        [memberId],
        { apply: false },
      );

      expect(executions).toEqual([]);
      expect(fakeGuild.calls).toEqual([]);
      const stored = await db.query.member.findFirst({
        where: eq(member.id, memberId),
      });
      expect(stored?.status).toBe("honorary");
      const discrepancies = await getDiscrepancies({ memberId });
      expect(discrepancies.map(({ kind }) => kind)).toEqual(["missing_access"]);
    });

    it("rejects a preview that went stale and keeps the old state", async () => {
      const memberId = await createTestMember("Jan Kowalski", "active");
      await joinAndLink(memberId, 100, "jan");
      const mutate = setStatus(memberId, "honorary");
      const planned = await preview(mutate, [memberId]);
      await db.delete(accessRule).where(eq(accessRule.targetId, HONORARY));

      await expect(
        commitWithAccessChanges(mutate, {
          memberIds: [memberId],
          permissions: board,
          approved: {
            discord: {
              apply: true,
              fingerprint: planned.providers[0].fingerprint,
            },
          },
          origin: "member.update",
        }),
      ).rejects.toThrow(STALE_PREVIEW_MESSAGE);

      const stored = await db.query.member.findFirst({
        where: eq(member.id, memberId),
      });
      expect(stored?.status).toBe("active");
      expect(fakeGuild.calls).toEqual([]);
    });

    it("keeps the HRownik change and reports a partial failure", async () => {
      const first = await createTestMember("Jan Kowalski", "active");
      const second = await createTestMember("Anna Nowak", "active");
      await joinAndLink(first, 100, "jan");
      await joinAndLink(second, 101, "anna");
      failNext(
        "addGuildMemberRole",
        new DiscordApiError(
          403,
          DiscordErrorCode.MISSING_PERMISSIONS,
          "/roles",
          "",
        ),
      );

      const { executions } = await commit(
        async (tx) => {
          await setStatus(first, "honorary")(tx);
          await setStatus(second, "honorary")(tx);
        },
        [first, second],
      );

      const [execution] = executions;
      expect(execution.operations.map(({ status }) => status)).toEqual([
        "failed",
        "succeeded",
      ]);
      expect(execution.operations[0].error).toContain("Zarządzanie rolami");
      const statuses = await db.query.member.findMany({
        where: (table, { inArray }) => inArray(table.id, [first, second]),
      });
      expect(statuses.map(({ status }) => status)).toEqual([
        "honorary",
        "honorary",
      ]);
      // Only the failed one is still a discrepancy, and it is not retried
      // blindly: a missing permission needs a human.
      const [failedOperation, succeededOperation] = execution.operations;
      const stillOpen = await getDiscrepancies({
        memberId: failedOperation.memberId ?? "",
      });
      const settled = await getDiscrepancies({
        memberId: succeededOperation.memberId ?? "",
      });
      expect(stillOpen.map(({ kind }) => kind)).toEqual(["missing_access"]);
      expect(settled).toEqual([]);
      await runAccessWorker();
      expect(
        [snowflake(100), snowflake(101)].filter((id) =>
          rolesOf(id).includes(HONORARY),
        ),
      ).toHaveLength(1);
    });
  });

  describe("changes made on Discord", () => {
    it("detects a removed mapped role and an extra one", async () => {
      await insertRule(role(FRONTEND), {
        subjectType: "section",
        subjectId: sections.Frontend,
      });
      const memberId = await createTestMember("Jan Kowalski", "active", [
        sections.Backend,
      ]);
      await joinAndLink(memberId, 100, "jan", [BACKEND]);
      expect(await getDiscrepancies({ memberId })).toEqual([]);

      setRoles(snowflake(100), [FRONTEND]);
      await scanDiscord();

      const found = await getDiscrepancies({ memberId });
      expect(
        found
          .map(
            ({ kind, target }) => `${kind} ${roleName.get(target?.id ?? "")}`,
          )
          .toSorted(),
      ).toEqual(["extra_access Frontend", "missing_access Backend"]);
    });

    it("ignores roles no mapping manages", async () => {
      const memberId = await createTestMember("Jan Kowalski", "active");
      await joinAndLink(memberId, 100, "jan", [snowflake(999)]);
      addRole(snowflake(999), "Moderator");
      setRoles(snowflake(100), [snowflake(999)]);
      await scanDiscord();

      expect(await getDiscrepancies({ memberId })).toEqual([]);
    });
  });

  describe("invitations", () => {
    it("hands out the link once and waits for the account to join", async () => {
      const memberId = await createTestMember("Jan Kowalski", "inactive");
      const { linkAccountToMember } = await import("@/lib/access/accounts");
      await linkAccountToMember(
        db,
        {
          newAccount: {
            provider: "discord",
            externalId: snowflake(100),
            handle: "jan",
            displayName: null,
          },
        },
        memberId,
        null,
      );

      const { executions } = await commit(setStatus(memberId, "active"), [
        memberId,
      ]);

      const [operation] = executions[0].operations;
      expect(operation).toMatchObject({
        kind: "invite",
        status: "succeeded",
        inviteUrl: "https://discord.gg/kod1",
      });
      const [stored] = await janMemberships();
      expect(stored).toMatchObject({ state: "invited", targetId: GUILD_ID });
      expect(stored.expiresAt?.getTime()).toBeGreaterThan(
        Date.now() + 6 * 24 * 60 * 60 * 1000,
      );
      const persisted = JSON.stringify([
        await db.select().from(accessEvent),
        await db.select().from(accessOperation),
      ]);
      expect(persisted).not.toContain("discord.gg");

      await scanDiscord();
      expect(await janMemberships()).toMatchObject([{ state: "invited" }]);

      addMember(snowflake(100), "jan");
      await scanDiscord();
      expect(await janMemberships()).toMatchObject([{ state: "member" }]);
    });
  });

  describe("creating a member", () => {
    it("returns the one-time invite link with the results", async () => {
      const form = {
        fullName: "Nowa Osoba",
        status: "new" as const,
        emails: [{ email: "nowa@example.com", kind: "login" as const }],
        roleAssignments: [],
        sendGithubInvite: false,
      };
      const planned = await previewCreateMember(form);
      expect(planned.providers[0].operations.map(({ kind }) => kind)).toEqual([
        "invite",
      ]);

      const result = await createMember(form, {
        discord: {
          apply: true,
          fingerprint: planned.providers[0].fingerprint,
        },
      });

      const [operation] = result.executions[0].operations;
      expect(operation).toMatchObject({
        kind: "invite",
        status: "succeeded",
        inviteUrl: "https://discord.gg/kod1",
      });
      expect(result.query).toBe("");
    });
  });

  describe("rate limits and retries", () => {
    it("schedules a retry after Discord's retry_after", async () => {
      const memberId = await createTestMember("Jan Kowalski", "active");
      await joinAndLink(memberId, 100, "jan");
      failNext(
        "addGuildMemberRole",
        new DiscordRateLimitError("/roles", 30_000, {
          global: false,
          scope: "user",
        }),
      );

      const before = Date.now();
      const { executions } = await commit(setStatus(memberId, "honorary"), [
        memberId,
      ]);

      expect(executions[0].operations.map(({ status }) => status)).toEqual([
        "pending",
      ]);
      const [row] = await db.select().from(accessOperation);
      expect(row.attempts).toBe(1);
      const nextAttemptAt = row.nextAttemptAt?.getTime() ?? 0;
      expect(nextAttemptAt).toBeGreaterThanOrEqual(before + 30_000 - 1000);
      expect(nextAttemptAt).toBeLessThanOrEqual(Date.now() + 30_000);

      await runAccessWorker();
      expect(fakeGuild.calls).toEqual([]);

      await backdate();
      await runAccessWorker();
      expect(rolesOf(snowflake(100))).toContain(HONORARY);
      const [retried] = await db.select().from(accessOperation);
      expect(retried.status).toBe("succeeded");
    });

    it("retries only the operations that are still justified", async () => {
      const first = await createTestMember("Jan Kowalski", "active");
      const second = await createTestMember("Anna Nowak", "active");
      await joinAndLink(first, 100, "jan");
      await joinAndLink(second, 101, "anna");
      const outage = new DiscordApiError(503, null, "/roles", "unavailable");
      failNext("addGuildMemberRole", outage, outage);

      await commit(
        async (tx) => {
          await setStatus(first, "honorary")(tx);
          await setStatus(second, "honorary")(tx);
        },
        [first, second],
      );
      const queued = await db.select().from(accessOperation);
      expect(queued.map(({ status }) => status)).toEqual([
        "pending",
        "pending",
      ]);

      // Anna is no longer honorary by the time the worker comes back.
      await db
        .update(member)
        .set({ status: "inactive" })
        .where(eq(member.id, second));
      await backdate();
      await runAccessWorker();

      const rows = await db.select().from(accessOperation);
      expect(
        Object.fromEntries(rows.map((row) => [row.memberId, row.status])),
      ).toEqual({ [first]: "succeeded", [second]: "skipped" });
      expect(rolesOf(snowflake(100))).toContain(HONORARY);
      expect(rolesOf(snowflake(101))).not.toContain(HONORARY);
    });

    it("drops the snapshot of someone who left instead of retrying", async () => {
      const memberId = await createTestMember("Jan Kowalski", "active");
      const accountId = await joinAndLink(memberId, 100, "jan", [BACKEND]);
      fakeGuild.members.delete(snowflake(100));

      const { executions } = await commit(setStatus(memberId, "honorary"), [
        memberId,
      ]);

      expect(executions[0].operations[0]).toMatchObject({
        status: "failed",
        error: "Konto nie jest już na serwerze Discord.",
      });
      expect(await membershipsOf(accountId)).toEqual([]);
    });
  });

  describe("delegating a project role to its leaders", () => {
    let projectId: string;
    let teamId: string;
    let leader: MemberPermissions;
    let memberId: string;

    const join = (id: string) => async (tx: Transaction) => {
      const developer = await tx.query.roleDefinition.findFirst({
        where: (table, { eq: equals }) => equals(table.name, "programista"),
      });
      await tx.insert(teamMember).values({
        teamId,
        memberId: id,
        roleDefinitionId: developer?.id ?? "",
      });
    };

    beforeEach(async () => {
      const [projectRow] = await db
        .insert(project)
        .values({ name: "ToPWR", slug: `topwr-${Date.now()}` })
        .returning();
      const [teamRow] = await db
        .insert(team)
        .values({ projectId: projectRow.id, name: "Mobile" })
        .returning();
      projectId = projectRow.id;
      teamId = teamRow.id;
      leader = {
        memberId: await createTestMember("Lider Projektu", "active"),
        grants: new Set(),
        leadProjectIds: [projectId],
      };
      addRole(TOPWR_MOBILE, "ToPWR Mobile");
      await insertRule(role(TOPWR_MOBILE), {
        subjectType: "team",
        subjectId: teamId,
      });
      memberId = await createTestMember("Jan Kowalski", "active");
      await joinAndLink(memberId, 100, "jan");
      await scanDiscord();
    });

    async function leaderPreview() {
      const planned = await preview(join(memberId), [memberId], leader);
      return planned.providers[0];
    }

    it("lets a project leader apply it automatically", async () => {
      const planned = await leaderPreview();
      expect(planned.operations.map(({ requires }) => requires)).toEqual([
        `project:${projectId}`,
      ]);

      const { executions } = await commit(join(memberId), [memberId], {
        permissions: leader,
      });

      expect(executions[0].operations.map(({ status }) => status)).toEqual([
        "succeeded",
      ]);
      expect(rolesOf(snowflake(100))).toEqual([TOPWR_MOBILE]);
    });

    async function leaderOutcome() {
      const planned = await leaderPreview();
      const { executions } = await commit(join(memberId), [memberId], {
        permissions: leader,
      });
      return {
        operations: planned.operations,
        blocked: planned.blocked.map(({ reason }) => reason),
        executions,
        calls: fakeGuild.calls,
      };
    }

    const refused = {
      operations: [],
      blocked: ["unauthorized"],
      executions: [],
      calls: [],
    };

    it("refuses a role that is also mapped outside the project", async () => {
      await insertRule(role(TOPWR_MOBILE), {
        subjectType: "member_status",
        statuses: ["honorary"],
      });

      expect(await leaderOutcome()).toEqual(refused);
    });

    it("refuses a role with administrative permissions", async () => {
      updateRole(TOPWR_MOBILE, { permissions: DiscordPermission.MANAGE_ROLES });
      await scanDiscord();

      expect(await leaderOutcome()).toEqual(refused);
    });

    it("refuses a role the board stopped delegating", async () => {
      const target = await db.query.accessTarget.findFirst({
        where: (table, { eq: equals }) =>
          equals(table.externalId, TOPWR_MOBILE),
      });
      await setTargetDelegationRow(db, target?.id ?? "", true, null);

      expect(await leaderOutcome()).toEqual(refused);
    });

    it("lets the board apply what the leader may not", async () => {
      await insertRule(role(TOPWR_MOBILE), {
        subjectType: "member_status",
        statuses: ["honorary"],
      });

      const previews = await preview(join(memberId), [memberId]);
      const [planned] = previews.providers;

      expect(planned.operations.map(({ requires }) => requires)).toEqual([
        "board",
      ]);
    });
  });
});
