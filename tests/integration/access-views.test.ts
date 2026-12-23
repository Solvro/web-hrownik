import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { db } from "@/db";
import { accessException } from "@/db/schema/access";
import { project, team, teamMember } from "@/db/schema/projects";
import {
  registerAccessProvider,
  unregisterAccessProvider,
} from "@/lib/access/providers/registry";
import {
  getMemberAccess,
  getVisibleDiscrepancyCounts,
  listAccessEvents,
  listAccessExceptions,
  listAccessRules,
  listIntegrationProviders,
  listOpenOperations,
  listTargetDelegations,
} from "@/lib/access/views";
import { getMemberPermissions } from "@/lib/permissions";

import { discordRole } from "../fixtures/access";
import type { FakeProvider } from "../fixtures/fake-access-provider";
import { createFakeProvider } from "../fixtures/fake-access-provider";
import {
  createTestMember,
  insertRule,
  linkAccount,
  resetAccessTables,
} from "./access-helpers";
import { getAdminMemberId, resetMembersAndSections } from "./helpers";

const BACKEND_ROLE = discordRole("backend");
const EXTRA_ROLE = discordRole("stara");

describe("access views", () => {
  let provider: FakeProvider;
  let memberId: string;

  beforeEach(async () => {
    const sections = await resetMembersAndSections();
    await resetAccessTables();
    provider = createFakeProvider("discord");
    registerAccessProvider(provider);
    await insertRule(provider.root, {
      subjectType: "member_status",
      statuses: ["active"],
    });
    await insertRule(BACKEND_ROLE, {
      subjectType: "section",
      subjectId: sections.Backend,
    });
    await insertRule(EXTRA_ROLE, {
      subjectType: "section",
      subjectId: sections.Frontend,
    });
    memberId = await createTestMember("Jan Kowalski", "active", [
      sections.Backend,
    ]);
    await linkAccount(provider, memberId, "1", [provider.root, EXTRA_ROLE]);
  });

  afterEach(() => {
    unregisterAccessProvider("discord");
  });

  it("hides everything without a configured platform", async () => {
    provider.configured = false;
    const board = await getMemberPermissions(await getAdminMemberId());
    expect(listIntegrationProviders()).toEqual([]);
    expect(await getVisibleDiscrepancyCounts(board)).toBeNull();
    expect(await getMemberAccess(memberId, board)).toEqual([]);
  });

  it("shows expected and held targets of a member", async () => {
    const board = await getMemberPermissions(await getAdminMemberId());
    const [discord] = await getMemberAccess(memberId, board);
    const states = Object.fromEntries(
      discord.targets.map((target) => [
        target.target.id,
        [target.expected !== null, target.actual?.state ?? null],
      ]),
    );
    expect(states).toEqual({
      backend: [true, null],
      guild: [true, "member"],
      stara: [false, "member"],
    });
    const counts = await getVisibleDiscrepancyCounts(board);
    expect(counts?.byMember[memberId]).toBe(2);
  });

  it("explains why section roles aren't delegated", async () => {
    const board = await getMemberPermissions(await getAdminMemberId());
    const rows = await listTargetDelegations(board, "discord");
    const backend = rows.find(({ target }) => target.id === "backend");
    expect(backend?.status).toEqual({
      delegated: false,
      reason: "not_project_only",
    });
  });

  describe("authorization", () => {
    it("shows nothing about another member to a plain member", async () => {
      const other = await createTestMember("Obca", "active");
      const permissions = await getMemberPermissions(other);
      expect(await getMemberAccess(memberId, permissions)).toEqual([]);
    });

    it("shows a member their own access, including exceptions", async () => {
      await db.insert(accessException).values({
        provider: "discord",
        memberId,
        kind: "keep",
        targetKind: EXTRA_ROLE.kind,
        targetId: EXTRA_ROLE.id,
        reason: "Zostaje do końca roku",
      });
      const own = await getMemberPermissions(memberId);
      const [discord] = await getMemberAccess(memberId, own);
      expect(discord.account?.id).toBeDefined();
      expect(
        discord.targets.find(({ target }) => target.id === "stara")?.exception
          ?.reason,
      ).toBe("Zostaje do końca roku");
    });

    it("shows a leader only the targets delegated to their project", async () => {
      const [projectRow] = await db
        .insert(project)
        .values({ name: "ToPWR", slug: `topwr-${Date.now()}` })
        .returning();
      try {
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
        const leadRole = await db.query.roleDefinition.findFirst({
          where: (table, { eq: equals }) => equals(table.name, "Tech Lead"),
        });
        expect(leadRole).toBeDefined();
        await db.insert(teamMember).values([
          {
            teamId: teamRow.id,
            memberId: leaderId,
            roleDefinitionId: leadRole?.id ?? "",
          },
          {
            teamId: teamRow.id,
            memberId,
            roleDefinitionId: leadRole?.id ?? "",
          },
        ]);
        await db.insert(accessException).values({
          provider: "discord",
          memberId,
          kind: "skip",
          targetKind: mobileRole.kind,
          targetId: mobileRole.id,
          reason: "Prywatny powód",
        });
        const leader = await getMemberPermissions(leaderId);
        const [discord] = await getMemberAccess(memberId, leader);
        expect(discord.account).toBeNull();
        expect(discord.targets.map(({ target }) => target.id)).toEqual([
          "topwr-mobile",
        ]);
        expect(discord.targets[0].exception).toBeNull();
      } finally {
        await db.delete(project).where(eq(project.id, projectRow.id));
      }
    });

    it("denies listings without integrations:read", async () => {
      const other = await getMemberPermissions(
        await createTestMember("Obca", "active"),
      );
      expect(await listTargetDelegations(other, "discord")).toEqual([]);
      expect(await listAccessRules(other, "discord")).toEqual([]);
      expect(await listAccessExceptions(other, "discord")).toEqual([]);
      expect(await listOpenOperations(other, "discord")).toEqual([]);
      expect(await listAccessEvents(other, { page: 1, pageSize: 10 })).toEqual({
        rows: [],
        total: 0,
      });
    });
  });
});
