import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  applyAccessActions,
  cancelOperation,
  createAccessException,
  createAccessRule,
  deleteAccessRule,
  ignoreExternalAccount,
  linkExternalAccount,
  retryOperation,
  runScanNow,
  setTargetDelegation,
  unlinkExternalAccount,
  updateAccessRule,
} from "@/actions/access";
import { db } from "@/db";
import {
  accessEvent,
  accessOperation,
  accessTarget,
  externalAccount,
} from "@/db/schema/access";
import { member } from "@/db/schema/members";
import { project, team, teamMember } from "@/db/schema/projects";
import { getDiscrepancies } from "@/lib/access/discrepancies";
import {
  registerAccessProvider,
  unregisterAccessProvider,
} from "@/lib/access/providers/registry";
import type {
  AccessRuleFormValues,
  OperationIdentity,
} from "@/lib/schemas/access";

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

// null = the seeded administrator.
const actor = vi.hoisted(() => ({ memberId: null as string | null }));

vi.mock("@/lib/current-member", () => ({
  getCurrentMember: async () => ({
    id: actor.memberId ?? (await getAdminMemberId()),
  }),
}));

vi.mock("next/cache", () => ({
  revalidatePath: vi.fn(),
}));

const BACKEND_ROLE = discordRole("backend");

async function findOrThrow<T>(query: Promise<T | undefined>): Promise<T> {
  const row = await query;
  if (row === undefined) {
    throw new Error("Expected row is missing.");
  }
  return row;
}

async function failedOperation(
  provider: FakeProvider,
  identity: OperationIdentity,
) {
  provider.respond = () => ({
    status: "failed",
    error: "Missing Permissions",
    retryable: false,
  });
  const result = await applyAccessActions([identity]);
  provider.respond = () => null;
  return result.executions[0].operations[0];
}

describe("access actions", () => {
  let provider: FakeProvider;
  let sections: Record<string, string>;
  let memberId: string;
  let accountId: string;

  beforeEach(async () => {
    sections = await resetMembersAndSections();
    await resetAccessTables();
    provider = createFakeProvider("discord");
    registerAccessProvider(provider);
    actor.memberId = null;

    await insertRule(provider.root, {
      subjectType: "member_status",
      statuses: ["active"],
    });
    await insertRule(BACKEND_ROLE, {
      subjectType: "section",
      subjectId: sections.Backend,
    });
    memberId = await createTestMember("Jan Kowalski", "active", [
      sections.Backend,
    ]);
    accountId = await linkAccount(provider, memberId, "1", [provider.root]);
  });

  afterEach(() => {
    unregisterAccessProvider(provider.key);
  });

  const addBackend = () => ({
    provider: "discord" as const,
    kind: "add" as const,
    targetKind: "discord_role" as const,
    targetId: "backend",
    accountId,
    memberId,
  });

  describe("applyAccessActions", () => {
    it("applies a suggested operation from the discrepancy list", async () => {
      const [discrepancy] = await getDiscrepancies({ memberId });
      expect(discrepancy.kind).toBe("missing_access");

      const result = await applyAccessActions([addBackend()]);

      expect(result.rejected).toEqual([]);
      expect(result.executions[0].operations[0].status).toBe("succeeded");
      expect(await membershipsOf(accountId)).toContain(
        "discord_role:backend:member",
      );
      expect(await getDiscrepancies({ memberId })).toEqual([]);
    });

    it("rejects operations that are no longer valid", async () => {
      const result = await applyAccessActions([
        { ...addBackend(), targetId: "other-role" },
      ]);
      expect(result.executions).toEqual([]);
      expect(result.rejected.map(({ reason }) => reason)).toEqual(["stale"]);
    });

    it("lets a leader apply only operations delegated to their project", async () => {
      const [projectRow] = await db
        .insert(project)
        .values({ name: "ToPWR", slug: `topwr-${Date.now()}` })
        .returning();
      const [teamRow] = await db
        .insert(team)
        .values({ projectId: projectRow.id, name: "Mobile" })
        .returning();
      const mobileRole = discordRole("topwr-mobile");
      await insertRule(mobileRole, {
        subjectType: "team",
        subjectId: teamRow.id,
      });
      const leaderId = await createTestMember("Liderka", "active");
      const leadRole = await findOrThrow(
        db.query.roleDefinition.findFirst({
          where: (table, { eq: equals }) => equals(table.name, "Tech Lead"),
        }),
      );
      await db.insert(teamMember).values([
        {
          teamId: teamRow.id,
          memberId: leaderId,
          roleDefinitionId: leadRole.id,
        },
        { teamId: teamRow.id, memberId, roleDefinitionId: leadRole.id },
      ]);
      actor.memberId = leaderId;

      const result = await applyAccessActions([
        addBackend(),
        { ...addBackend(), targetId: "topwr-mobile" },
      ]);

      expect(
        result.rejected.map(({ operation, reason }) => [
          operation.targetId,
          reason,
        ]),
      ).toEqual([["backend", "unauthorized"]]);
      expect(
        result.executions[0].operations.map(({ target, status }) => [
          target.id,
          status,
        ]),
      ).toEqual([["topwr-mobile", "succeeded"]]);
    });

    it("refuses members without any say over access", async () => {
      actor.memberId = await createTestMember("Zwykły", "active");
      await expect(applyAccessActions([addBackend()])).rejects.toThrow(
        "Brak uprawnień do zmiany dostępów.",
      );
    });

    it("removes an unknown account from the platform on request", async () => {
      const strangerId = await linkAccount(provider, null, "999", [
        provider.root,
      ]);
      const result = await applyAccessActions([
        {
          provider: "discord",
          kind: "remove_from_platform",
          targetKind: "discord_guild",
          targetId: "guild",
          accountId: strangerId,
          memberId: null,
        },
      ]);
      expect(result.executions[0].operations[0].status).toBe("succeeded");
      expect(await membershipsOf(strangerId)).toEqual([]);
    });
  });

  describe("retryOperation / cancelOperation", () => {
    it("retries a failed operation", async () => {
      const operation = await failedOperation(provider, addBackend());
      expect(operation.status).toBe("failed");

      const retried = await retryOperation(operation.id);

      expect(retried?.status).toBe("succeeded");
      expect(await membershipsOf(accountId)).toContain(
        "discord_role:backend:member",
      );
    });

    it("cancels a failed operation, which then can't be retried", async () => {
      const operation = await failedOperation(provider, addBackend());
      await cancelOperation(operation.id);
      await expect(retryOperation(operation.id)).rejects.toThrow(
        "Tej operacji nie można ponowić.",
      );
      const stored = await db.query.accessOperation.findFirst({
        where: eq(accessOperation.id, operation.id),
        with: { batch: true },
      });
      expect(stored?.status).toBe("cancelled");
      expect(stored?.batch.status).toBe("completed");
    });
  });

  describe("account inventory", () => {
    it("links and unlinks Discord accounts, requiring exceptions instead of ignoring", async () => {
      const strangerId = await linkAccount(provider, null, "2", [
        provider.root,
      ]);
      const otherMemberId = await createTestMember("Anna Nowak", "active");

      await linkExternalAccount(strangerId, otherMemberId);
      expect(
        await db.query.externalAccount.findFirst({
          where: eq(externalAccount.id, strangerId),
        }),
      ).toMatchObject({
        memberId: otherMemberId,
        disposition: "linked",
        linkSource: "manual",
      });

      await expect(
        ignoreExternalAccount(strangerId, { reason: "bot" }),
      ).rejects.toThrow(
        "Dla kont Discorda dodaj wyjątek zamiast ignorowania konta.",
      );

      await unlinkExternalAccount(strangerId);
      await expect(
        ignoreExternalAccount(strangerId, {
          reason: "konto organizacyjne",
        }),
      ).rejects.toThrow(
        "Dla kont Discorda dodaj wyjątek zamiast ignorowania konta.",
      );
      expect(
        await db.query.externalAccount.findFirst({
          where: eq(externalAccount.id, strangerId),
        }),
      ).toMatchObject({
        memberId: null,
        disposition: "unmatched",
      });

      const events = await db.query.accessEvent.findMany({
        where: eq(accessEvent.externalAccountId, strangerId),
        orderBy: (table, { asc }) => [asc(table.createdAt)],
      });
      expect(events.map(({ action }) => action)).toEqual(["link", "unlink"]);
    });

    it("refuses a second account for one member on a platform", async () => {
      const strangerId = await linkAccount(provider, null, "3", []);
      await expect(linkExternalAccount(strangerId, memberId)).rejects.toThrow(
        "Ten członek ma już powiązane konto na tej platformie.",
      );
    });

    it("refuses to steal an account linked to someone else", async () => {
      const otherMemberId = await createTestMember("Anna Nowak", "active");
      await expect(
        linkExternalAccount(accountId, otherMemberId),
      ).rejects.toThrow("To konto jest już powiązane z innym członkiem.");
    });

    it("is board-only", async () => {
      actor.memberId = await createTestMember("Zwykły", "active");
      await expect(linkExternalAccount(accountId, memberId)).rejects.toThrow(
        "Tylko zarząd może zarządzać integracjami.",
      );
      await expect(runScanNow("discord")).rejects.toThrow(
        "Tylko zarząd może zarządzać integracjami.",
      );
    });
  });

  describe("rules, exceptions and delegation", () => {
    const ruleInput = (
      overrides: Partial<AccessRuleFormValues> = {},
    ): AccessRuleFormValues => ({
      provider: "discord",
      subjectType: "section",
      subjectId: sections.Frontend,
      statuses: [],
      targetKind: "discord_role",
      targetId: "frontend",
      targetLabel: "Frontend",
      accessLevel: "",
      ...overrides,
    });

    it("creates, updates and deletes a rule, adding the target to the catalogue", async () => {
      const { id } = await createAccessRule(ruleInput());
      const target = await db.query.accessTarget.findFirst({
        where: eq(accessTarget.externalId, "frontend"),
      });
      expect(target).toMatchObject({ label: "Frontend", provider: "discord" });

      await updateAccessRule(id, ruleInput({ subjectId: sections.Mobile }));
      const rule = await db.query.accessRule.findFirst({
        where: (table, { eq: equals }) => equals(table.id, id),
      });
      expect(rule?.subjectId).toBe(sections.Mobile);

      await deleteAccessRule(id);
      expect(
        await db.query.accessRule.findFirst({
          where: (table, { eq: equals }) => equals(table.id, id),
        }),
      ).toBeUndefined();
    });

    it.each<[string, Partial<AccessRuleFormValues>, string]>([
      [
        "a status rule without statuses",
        { subjectType: "member_status", subjectId: "" },
        "Wybierz co najmniej jeden status",
      ],
      [
        "a target of another platform",
        { targetKind: "github_team" },
        "Ten cel nie należy do wybranej platformy",
      ],
      [
        "a level on a role",
        { accessLevel: "maintainer" },
        "Ten cel nie ma poziomów dostępu",
      ],
    ])("rejects %s", async (_name, overrides, message) => {
      await expect(createAccessRule(ruleInput(overrides))).rejects.toThrow(
        message,
      );
    });

    it("rejects a subject that doesn't exist and duplicate rules", async () => {
      await expect(
        createAccessRule(ruleInput({ subjectId: "missing" })),
      ).rejects.toThrow(
        "Nie znaleziono wybranej sekcji, roli, zespołu lub projektu.",
      );
      await createAccessRule(ruleInput());
      await expect(createAccessRule(ruleInput())).rejects.toThrow();
    });

    it("an exception keeps access the rules would remove", async () => {
      await db
        .update(member)
        .set({ status: "inactive" })
        .where(eq(member.id, memberId));
      const discrepancies = await getDiscrepancies({ memberId });
      expect(discrepancies.map(({ kind }) => kind)).toEqual(["extra_access"]);

      await createAccessException({
        provider: "discord",
        memberId,
        externalAccountId: "",
        targetKind: "discord_guild",
        targetId: "guild",
        kind: "keep",
        reason: "Opiekun koła",
        expiresAt: "",
      });

      expect(await getDiscrepancies({ memberId })).toEqual([]);
    });

    it("toggles delegation of a target", async () => {
      const target = await findOrThrow(
        db.query.accessTarget.findFirst({
          where: eq(accessTarget.externalId, "backend"),
        }),
      );
      await setTargetDelegation(target.id, true);
      const updated = await db.query.accessTarget.findFirst({
        where: eq(accessTarget.id, target.id),
      });
      expect(updated?.delegationDisabled).toBe(true);
      await expect(setTargetDelegation("missing", true)).rejects.toThrow(
        "Nie znaleziono celu.",
      );
    });
  });

  it("runScanNow refreshes the snapshot", async () => {
    const result = await runScanNow("discord");
    expect(result.stats.accounts).toBe(1);
    provider.scanError = new Error("boom");
    await expect(runScanNow("discord")).rejects.toThrow(
      "Skan nie powiódł się. Poprzedni stan dostępów został zachowany.",
    );
  });
});
