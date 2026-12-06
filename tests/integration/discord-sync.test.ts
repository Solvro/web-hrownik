import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { updateMember } from "@/actions/members";
import { db } from "@/db";
import {
  accessEvent,
  accessScan,
  accessTarget,
  externalAccount,
} from "@/db/schema/access";
import { member } from "@/db/schema/members";
import { linkAccountToMember } from "@/lib/access/accounts";
import { getDiscrepancies } from "@/lib/access/discrepancies";
import { previewAccessChanges } from "@/lib/access/operations";
import { memberApiConfig } from "@/lib/api/resources";
import { SELF_DISCORD_EDIT_MESSAGE } from "@/lib/members/discord-hint";
import type { MemberPermissions } from "@/lib/permissions";
import { getMemberPermissions } from "@/lib/permissions";

import {
  GUILD_ID,
  addMember,
  addRole,
  deleteRole,
  failNext,
  resetFakeGuild,
  snowflake,
  updateRole,
} from "../fixtures/fake-discord-guild";
import {
  createTestMember,
  insertRule,
  membershipsOf,
  resetAccessTables,
} from "./access-helpers";
import {
  createMemberWithHint,
  joinAndLink,
  scanDiscord,
} from "./discord-helpers";
import { getAdminMemberId, resetMembersAndSections } from "./helpers";

const actor = vi.hoisted(() => ({ memberId: null as string | null }));

vi.mock("@/lib/integrations/discord", async (importOriginal) => {
  const { createDiscordMock } = await import("../fixtures/fake-discord-guild");
  return createDiscordMock(
    await importOriginal<typeof import("@/lib/integrations/discord")>(),
  );
});

vi.mock("@/lib/current-member", () => ({
  getCurrentMember: async () => ({
    id: actor.memberId ?? (await getAdminMemberId()),
  }),
}));

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

const JAN = snowflake(100);
const ANNA = snowflake(101);
const FRONTEND = snowflake(200);
const BACKEND = snowflake(201);
const guild = {
  provider: "discord",
  kind: "discord_guild",
  id: GUILD_ID,
} as const;
const role = (id: string) =>
  ({ provider: "discord", kind: "discord_role", id }) as const;

async function asMember(name: string): Promise<MemberPermissions> {
  const memberId = await createMemberWithHint(name, "stary");
  actor.memberId = memberId;
  return getMemberPermissions(memberId);
}

async function accountOf(externalId: string) {
  const account = await db.query.externalAccount.findFirst({
    where: eq(externalAccount.externalId, externalId),
  });
  if (account === undefined) {
    throw new Error(`no account ${externalId}`);
  }
  return account;
}

describe("discord inventory and identity", () => {
  beforeEach(async () => {
    await resetMembersAndSections();
    await resetAccessTables();
    resetFakeGuild();
    actor.memberId = null;
    addRole(FRONTEND, "Frontend");
    addRole(BACKEND, "Backend");
  });

  describe("inventory", () => {
    it("publishes the whole server, bots and owner included", async () => {
      addMember(JAN, "jan", { roleIds: [FRONTEND] });

      const outcome = await scanDiscord();

      expect(outcome.status).toBe("succeeded");
      const accounts = await db.query.externalAccount.findMany();
      expect(
        accounts
          .map(({ handle, isBot, isOwner, disposition }) => ({
            handle,
            isBot,
            isOwner,
            disposition,
          }))
          .toSorted((a, b) => String(a.handle).localeCompare(String(b.handle))),
      ).toEqual([
        {
          handle: "hrownik",
          isBot: true,
          isOwner: false,
          disposition: "unmatched",
        },
        {
          handle: "jan",
          isBot: false,
          isOwner: false,
          disposition: "unmatched",
        },
        {
          handle: "owner",
          isBot: false,
          isOwner: true,
          disposition: "unmatched",
        },
      ]);
      const jan = await accountOf(JAN);
      expect(await membershipsOf(jan.id)).toEqual([
        `discord_guild:${GUILD_ID}:member`,
        `discord_role:${FRONTEND}:member`,
      ]);

      // Bots and the owner are inventory only: never suggested for removal.
      const discrepancies = await getDiscrepancies({ provider: "discord" });
      const unknown = discrepancies.filter(
        ({ kind }) => kind === "unknown_account",
      );
      expect(unknown.map(({ account }) => account?.handle)).toEqual(["jan"]);
    });

    it("keeps the previous snapshot when the scan fails", async () => {
      addMember(JAN, "jan");
      await scanDiscord();
      addMember(ANNA, "anna");
      failNext("listGuildMembers", new Error("boom"));

      const outcome = await scanDiscord();

      expect(outcome).toMatchObject({ status: "failed", error: "boom" });
      const accounts = await db.query.externalAccount.findMany();
      const handles = accounts.map(({ handle }) => handle);
      expect(handles).not.toContain("anna");
      expect(handles).toContain("jan");
      const [failed] = await db.query.accessScan.findMany({
        where: eq(accessScan.status, "failed"),
      });
      expect(failed.error).toBe("boom");
    });

    it("follows a renamed role under the same id", async () => {
      await insertRule(role(FRONTEND), {
        subjectType: "member_status",
        statuses: ["active"],
      });
      await scanDiscord();
      const target = () =>
        db.query.accessTarget.findFirst({
          where: eq(accessTarget.externalId, FRONTEND),
        });
      expect(await target()).toMatchObject({
        label: "Frontend",
        deletedAt: null,
      });

      updateRole(FRONTEND, { name: "Frontend Web" });
      await scanDiscord();

      expect(await target()).toMatchObject({
        label: "Frontend Web",
        deletedAt: null,
      });
    });

    it("marks a deleted role and blocks grants of it", async () => {
      const sections = await resetMembersAndSections();
      await insertRule(role(FRONTEND), {
        subjectType: "section",
        subjectId: sections.Frontend,
      });
      const memberId = await createTestMember("Jan Kowalski", "active");
      const accountId = await joinAndLink(memberId, 100, "jan", [FRONTEND]);
      expect(await membershipsOf(accountId)).toContain(
        `discord_role:${FRONTEND}:member`,
      );

      deleteRole(FRONTEND);
      await scanDiscord();

      const gone = await db.query.accessTarget.findFirst({
        where: eq(accessTarget.externalId, FRONTEND),
      });
      expect(gone?.deletedAt).not.toBeNull();
      expect(await membershipsOf(accountId)).toEqual([
        `discord_guild:${GUILD_ID}:member`,
      ]);

      const board = await getMemberPermissions(await getAdminMemberId());
      const preview = await previewAccessChanges(
        async (tx) => {
          const { roleAssignment } = await import("@/db/schema/roles");
          const { getSectionMemberRole } =
            await import("@/lib/members/create-member");
          const sectionRole = await getSectionMemberRole(tx);
          await tx.insert(roleAssignment).values({
            memberId,
            roleDefinitionId: sectionRole.id,
            sectionId: sections.Frontend,
          });
        },
        { memberIds: [memberId], permissions: board },
      );
      expect(preview.providers[0].operations).toEqual([]);
      expect(preview.providers[0].blocked).toMatchObject([
        {
          reason: "precondition",
          operation: { precondition: "target_missing" },
        },
      ]);
    });
  });

  describe("matching accounts with the stored hint", () => {
    it("proposes an exact username match but does not link it", async () => {
      const memberId = await createMemberWithHint(
        "Jan Kowalski",
        "@Jan.Kowalski",
      );
      addMember(JAN, "jan.kowalski");

      await scanDiscord();

      const jan = await accountOf(JAN);
      expect(jan.memberId).toBeNull();
      const discrepancies = await getDiscrepancies({ provider: "discord" });
      const unknown = discrepancies.find(
        ({ kind, account }) =>
          kind === "unknown_account" && account?.externalId === JAN,
      );
      expect(unknown?.candidates).toEqual([
        { memberId, fullName: "Jan Kowalski", field: "discordHandle" },
      ]);
    });

    it("links a stored snowflake that is on the server", async () => {
      const memberId = await createMemberWithHint("Jan Kowalski", JAN);
      addMember(JAN, "ktos-inny");

      await scanDiscord();

      expect(await accountOf(JAN)).toMatchObject({
        memberId,
        disposition: "linked",
        linkSource: "matched",
      });
      const events = await db.query.accessEvent.findMany({
        where: eq(accessEvent.action, "link"),
      });
      expect(events).toHaveLength(1);
    });

    it("ignores a stored snowflake that is not on the server", async () => {
      await createMemberWithHint("Jan Kowalski", snowflake(777));
      addMember(JAN, "jan");

      await scanDiscord();

      const jan = await accountOf(JAN);
      expect(jan.memberId).toBeNull();
    });

    it("leaves a member who already has an account alone (link collision)", async () => {
      const memberId = await createMemberWithHint("Jan Kowalski", ANNA);
      const accountId = await joinAndLink(memberId, 100, "jan");
      addMember(ANNA, "anna");

      await scanDiscord();

      const anna = await accountOf(ANNA);
      const jan = await accountOf(JAN);
      expect(anna.memberId).toBeNull();
      expect(jan.id).toBe(accountId);
    });

    it("refuses to link an account that belongs to another member", async () => {
      const first = await createTestMember("Jan Kowalski", "active");
      const second = await createTestMember("Anna Nowak", "active");
      const accountId = await joinAndLink(first, 100, "jan");

      await expect(
        linkAccountToMember(db, { accountId }, second, null),
      ).rejects.toThrow("To konto jest już powiązane z innym członkiem");
      const jan = await accountOf(JAN);
      expect(jan.memberId).toBe(first);
    });

    it("keeps a member without a match visible and invitable", async () => {
      const memberId = await createMemberWithHint(
        "Jan Kowalski",
        "nie_ma_takiego",
      );
      await insertRule(guild, {
        subjectType: "member_status",
        statuses: ["active"],
      });
      addMember(JAN, "ktos-zupelnie-inny");

      await scanDiscord();

      const stored = await db.query.member.findFirst({
        where: eq(member.id, memberId),
      });
      expect(stored?.discordHandleHint).toBe("nie_ma_takiego");
      const discrepancies = await getDiscrepancies({ provider: "discord" });
      const missing = discrepancies.find(
        (discrepancy) => discrepancy.memberId === memberId,
      );
      expect(missing).toMatchObject({
        kind: "missing_identity",
        operations: [{ kind: "invite", precondition: null }],
      });
    });
  });

  describe("editing the Discord name", () => {
    it("refuses a member changing their own link", async () => {
      const permissions = await asMember("Jan Kowalski");

      await expect(
        updateMember(permissions.memberId, { discordHandleHint: "nowy" }),
      ).rejects.toThrow(SELF_DISCORD_EDIT_MESSAGE);
      const stored = await db.query.member.findFirst({
        where: eq(member.id, permissions.memberId),
      });
      expect(stored?.discordHandleHint).toBe("stary");
    });

    it("refuses the board editing its own link too, but not an unchanged one", async () => {
      const adminId = await getAdminMemberId();

      await expect(
        updateMember(adminId, { discordHandleHint: "nowy" }),
      ).rejects.toThrow(SELF_DISCORD_EDIT_MESSAGE);
      await updateMember(adminId, { discordHandleHint: "" });
    });

    it("lets the board set someone else's hint", async () => {
      const memberId = await createMemberWithHint("Jan Kowalski", "stary");

      await updateMember(memberId, { discordHandleHint: "nowy" });

      const stored = await db.query.member.findFirst({
        where: eq(member.id, memberId),
      });
      expect(stored?.discordHandleHint).toBe("nowy");
    });
  });

  it("does not expose Discord names through the public API", () => {
    expect(
      Object.keys(memberApiConfig.columns).filter((key) =>
        /discord/i.test(key),
      ),
    ).toEqual([]);
  });
});
