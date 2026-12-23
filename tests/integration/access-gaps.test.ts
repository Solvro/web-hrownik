import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  cancelOperation,
  createAccessRule,
  deleteAccessRule,
  retryOperation,
} from "@/actions/access";
import { previewActiveBoardTerm, setActiveBoardTerm } from "@/actions/boards";
import { db } from "@/db";
import {
  accessEvent,
  accessException,
  accessOperation,
  accessTarget,
  externalAccount,
  externalMembership,
} from "@/db/schema/access";
import { boardSettings, boardTerm } from "@/db/schema/boards";
import { roleAssignment, roleDefinition } from "@/db/schema/roles";
import { listMissingDefaultRules } from "@/lib/access/default-rules";
import { createOperationBatch } from "@/lib/access/operations";
import {
  registerAccessProvider,
  unregisterAccessProvider,
} from "@/lib/access/providers/registry";
import { listExternalAccounts } from "@/lib/access/views";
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

vi.mock("@/lib/current-member", () => ({
  getCurrentMember: async () => ({ id: await getAdminMemberId() }),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

const ROLE = discordRole("zarzad");

async function adminPermissions() {
  return getMemberPermissions(await getAdminMemberId());
}

describe("access sync gaps", () => {
  let provider: FakeProvider;

  beforeEach(async () => {
    await resetMembersAndSections();
    await resetAccessTables();
    provider = createFakeProvider("discord");
    registerAccessProvider(provider);
  });

  afterEach(() => {
    unregisterAccessProvider(provider.key);
  });

  it("proposes a default rule until the board adds or deletes it", async () => {
    const permissions = await adminPermissions();
    const [proposal] = await listMissingDefaultRules(permissions, "discord");
    expect(proposal).toMatchObject({
      subjectType: "member_status",
      statuses: ["new", "active", "honorary"],
      targetKind: "discord_guild",
    });
    const nobody = await createTestMember("Bez Uprawnień", "active");
    expect(
      await listMissingDefaultRules(
        await getMemberPermissions(nobody),
        "discord",
      ),
    ).toEqual([]);

    const { id } = await createAccessRule(proposal);
    expect(await listMissingDefaultRules(permissions, "discord")).toEqual([]);

    await deleteAccessRule(id);
    expect(await listMissingDefaultRules(permissions, "discord")).toEqual([]);
  });

  it("shows and applies the platform changes of a new active board term", async () => {
    const settings = await db.query.boardSettings.findFirst();
    const previousTermId = settings?.activeBoardTermId ?? "";
    const role = await db.query.roleDefinition.findFirst({
      where: eq(roleDefinition.scope, "board"),
    });
    const [term] = await db
      .insert(boardTerm)
      .values({ name: "gaps-next" })
      .returning();
    try {
      const memberId = await createTestMember("Nowy Prezes", "active");
      await db.insert(roleAssignment).values({
        memberId,
        roleDefinitionId: role?.id ?? "",
        boardTermId: term.id,
      });
      await insertRule(ROLE, {
        subjectType: "role_definition",
        subjectId: role?.id,
      });
      await linkAccount(provider, memberId, "1", [provider.root]);

      const preview = await previewActiveBoardTerm(term.id);
      expect(preview.providers[0].operations).toMatchObject([
        { kind: "add", memberId, target: ROLE },
      ]);
      expect(provider.executed).toEqual([]);

      await setActiveBoardTerm(term.id, {
        discord: { apply: true, fingerprint: preview.providers[0].fingerprint },
      });
      expect(provider.executed).toMatchObject([{ kind: "add", target: ROLE }]);
    } finally {
      await db
        .update(boardSettings)
        .set({ activeBoardTermId: previousTermId })
        .where(eq(boardSettings.id, "singleton"));
      await db.delete(boardTerm).where(eq(boardTerm.id, term.id));
    }
  });

  it("lists only accounts still on the platform, with their exceptions", async () => {
    const stays = await linkAccount(provider, null, "1", [provider.root]);
    await linkAccount(provider, null, "2", []);
    const failed = await linkAccount(provider, null, "3", [provider.root]);
    await db
      .update(externalMembership)
      .set({ state: "invite_failed" })
      .where(eq(externalMembership.externalAccountId, failed));
    const exception = {
      provider: "discord" as const,
      externalAccountId: stays,
      targetKind: provider.root.kind,
      targetId: provider.root.id,
      kind: "keep" as const,
    };
    await db.insert(accessException).values([
      { ...exception, reason: "Opiekun koła" },
      {
        ...exception,
        targetKind: ROLE.kind,
        targetId: ROLE.id,
        reason: "Wygasły",
        expiresAt: new Date("2020-01-01"),
      },
    ]);

    const accounts = await listExternalAccounts(
      "discord",
      await adminPermissions(),
    );

    expect(accounts.map(({ id }) => id)).toEqual([stays]);
    expect(accounts[0].exceptions).toMatchObject([
      { kind: "keep", targetLabel: null, reason: "Opiekun koła" },
    ]);
    expect(await db.query.externalAccount.findMany()).toHaveLength(3);
  });

  it("keeps outside collaborators the last scan saw, and no departed ones", async () => {
    const scannedAt = new Date("2026-06-01T12:00:00Z");
    await db.insert(accessTarget).values({
      provider: "github",
      kind: "github_org",
      externalId: "Solvro",
      label: "Solvro",
      seenAt: scannedAt,
    });
    const collaborator = {
      provider: "github" as const,
      metadata: { outsideCollaborator: true },
    };
    await db.insert(externalAccount).values([
      { ...collaborator, externalId: "1", lastSeenAt: scannedAt },
      {
        ...collaborator,
        externalId: "2",
        lastSeenAt: new Date("2026-05-01T12:00:00Z"),
      },
      { provider: "github", externalId: "3", lastSeenAt: scannedAt },
    ]);

    const accounts = await listExternalAccounts(
      "github",
      await adminPermissions(),
    );

    const stored = await db.query.externalAccount.findFirst({
      where: eq(externalAccount.id, accounts[0]?.id ?? ""),
    });
    expect(accounts).toHaveLength(1);
    expect(stored?.externalId).toBe("1");
  });

  it("logs skipped and cancelled operations", async () => {
    const adminId = await getAdminMemberId();
    const queue = async () => {
      const batchId = await createOperationBatch(db, {
        provider: "discord",
        origin: "access.correction",
        createdByMemberId: adminId,
        // Nothing expects this role, so a retry finds it unnecessary.
        operations: [
          {
            provider: "discord",
            kind: "add",
            target: ROLE,
            account: null,
            memberId: null,
            level: null,
            previousLevel: null,
            grantee: null,
            precondition: null,
            requires: "board",
            reasons: [],
          },
        ],
        memberNames: new Map(),
        accounts: [],
        existingMemberIds: new Set(),
      });
      const row = await db.query.accessOperation.findFirst({
        where: eq(accessOperation.batchId, batchId),
      });
      return row?.id ?? "";
    };

    expect(await retryOperation(await queue())).toMatchObject({
      status: "skipped",
    });
    await cancelOperation(await queue());

    const events = await db.select().from(accessEvent);
    expect(
      Object.fromEntries(events.map((row) => [row.action, row.detail])),
    ).toEqual(
      Object.fromEntries([
        [
          "operation.cancel",
          "Anulowano operację „Nadanie dostępu”. Nie będzie ponawiana.",
        ],
        [
          "operation.skip",
          "Operacja „Nadanie dostępu” nie była już potrzebna, więc jej nie wykonaliśmy.",
        ],
      ]),
    );
    expect(events.every((event) => event.triggeredByMemberId === adminId)).toBe(
      true,
    );
    expect(provider.executed).toEqual([]);
  });
});
