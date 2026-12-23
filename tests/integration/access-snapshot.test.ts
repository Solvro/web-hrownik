import { and, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { db } from "@/db";
import {
  accessRule,
  accessScan,
  externalAccount,
  externalMembership,
} from "@/db/schema/access";
import { member } from "@/db/schema/members";
import { section } from "@/db/schema/sections";
import {
  registerAccessProvider,
  unregisterAccessProvider,
} from "@/lib/access/providers/registry";
import { getLastSuccessfulScan, runAccessScan } from "@/lib/access/scan";
import { setMembership } from "@/lib/access/snapshot";
import { deleteRulesForSubject, loadAccessRules } from "@/lib/access/state";
import { applyMembershipChanges } from "@/lib/access/webhooks";

import { discordRole } from "../fixtures/access";
import type { FakeProvider } from "../fixtures/fake-access-provider";
import {
  createFakeProvider,
  scannedAccount,
  scannedMembership,
} from "../fixtures/fake-access-provider";
import {
  createTestMember,
  insertRule,
  linkAccount,
  membershipsOf,
  resetAccessTables,
} from "./access-helpers";
import { resetMembersAndSections } from "./helpers";

const DAY = 86_400_000;

async function recordInvite(
  provider: FakeProvider,
  accountId: string,
  expiresAt: Date | null,
) {
  await setMembership(db, {
    accountId,
    target: provider.root,
    values: {
      state: "invited",
      level: null,
      externalRef: null,
      expiresAt,
      detail: null,
    },
    seenVia: "operation",
  });
}

describe("snapshot merging", () => {
  let provider: FakeProvider;
  let accountId: string;

  beforeEach(async () => {
    await resetMembersAndSections();
    await resetAccessTables();
    // Discord: scans can't see invite links.
    provider = createFakeProvider("discord");
    registerAccessProvider(provider);
    const memberId = await createTestMember("Jan Kowalski", "active");
    accountId = await linkAccount(provider, memberId, "1", []);
  });

  afterEach(() => {
    unregisterAccessProvider(provider.key);
  });

  it("keeps an invitation recorded by an operation that the scan can't see", async () => {
    await recordInvite(provider, accountId, new Date(Date.now() + DAY));
    await runAccessScan(provider);
    expect(await membershipsOf(accountId)).toEqual([
      "discord_guild:guild:invited",
    ]);
  });

  it("replaces the invitation once the scan sees the account join", async () => {
    await recordInvite(provider, accountId, new Date(Date.now() + DAY));
    provider.platform.memberships = [scannedMembership("1", provider.root)];
    await runAccessScan(provider);
    expect(await membershipsOf(accountId)).toEqual([
      "discord_guild:guild:member",
    ]);
    const [row] = await db
      .select()
      .from(externalMembership)
      .where(eq(externalMembership.externalAccountId, accountId));
    expect(row.seenVia).toBe("scan");
  });

  it("drops a never-expiring invitation after 14 days", async () => {
    await recordInvite(provider, accountId, null);
    await runAccessScan(provider);
    expect(await membershipsOf(accountId)).toEqual([
      "discord_guild:guild:invited",
    ]);
    await db
      .update(externalMembership)
      .set({ seenAt: new Date(Date.now() - 15 * DAY) });
    await runAccessScan(provider);
    expect(await membershipsOf(accountId)).toEqual([]);
  });

  it("drops an expired invitation", async () => {
    await recordInvite(provider, accountId, new Date(Date.now() - 1000));
    await runAccessScan(provider);
    expect(await membershipsOf(accountId)).toEqual([]);
  });

  it("drops recorded invitations on platforms whose scans see invitations", async () => {
    unregisterAccessProvider(provider.key);
    const github = createFakeProvider("github");
    registerAccessProvider(github);
    const githubAccountId = await linkAccount(github, null, "g1", []);
    await setMembership(db, {
      accountId: githubAccountId,
      target: github.root,
      values: {
        state: "invited",
        level: null,
        externalRef: null,
        expiresAt: new Date(Date.now() + DAY),
        detail: null,
      },
      seenVia: "operation",
    });
    await runAccessScan(github);
    expect(await membershipsOf(githubAccountId)).toEqual([]);
    unregisterAccessProvider(github.key);
  });

  it("keeps webhook changes that arrive while a scan is reading", async () => {
    const scan = provider.scan;
    provider.scan = async (scope) => {
      const result = await scan(scope);
      await applyMembershipChanges("discord", [
        {
          kind: "membership",
          account: scannedAccount("1"),
          membership: {
            targetKind: "discord_role",
            targetId: "r-new",
            state: "member",
            level: null,
            externalRef: null,
            expiresAt: null,
            detail: null,
          },
        },
      ]);
      return result;
    };

    await runAccessScan(provider);

    expect(await membershipsOf(accountId)).toEqual([
      "discord_role:r-new:member",
    ]);
  });
});

describe("applyMembershipChanges", () => {
  beforeEach(async () => {
    await resetMembersAndSections();
    await resetAccessTables();
  });

  it("adds accounts, renames them and tracks memberships", async () => {
    const guild = {
      provider: "discord" as const,
      kind: "discord_guild" as const,
      id: "guild",
    };
    const membershipOf = (
      targetId: string,
      kind: "discord_guild" | "discord_role",
    ) => ({
      targetKind: kind,
      targetId,
      state: "member" as const,
      level: null,
      externalRef: null,
      expiresAt: null,
      detail: null,
    });
    await applyMembershipChanges("discord", [
      {
        kind: "membership",
        account: scannedAccount("7"),
        membership: membershipOf(guild.id, "discord_guild"),
      },
      {
        kind: "membership",
        account: scannedAccount("7"),
        membership: membershipOf("r1", "discord_role"),
      },
      { kind: "account", account: scannedAccount("7", { handle: "nowy" }) },
    ]);
    const account = await db.query.externalAccount.findFirst({
      where: and(
        eq(externalAccount.provider, "discord"),
        eq(externalAccount.externalId, "7"),
      ),
    });
    expect(account?.handle).toBe("nowy");
    const accountId = account?.id ?? "";
    expect(await membershipsOf(accountId)).toEqual([
      "discord_guild:guild:member",
      "discord_role:r1:member",
    ]);

    await applyMembershipChanges("discord", [
      {
        kind: "removed",
        accountExternalId: "7",
        targetKind: "discord_role",
        targetId: "r1",
      },
    ]);
    expect(await membershipsOf(accountId)).toEqual([
      "discord_guild:guild:member",
    ]);

    await applyMembershipChanges("discord", [
      { kind: "left", accountExternalId: "7" },
      { kind: "left", accountExternalId: "unknown" },
    ]);
    expect(await membershipsOf(accountId)).toEqual([]);
    const rows = await db.select().from(externalMembership);
    expect(rows).toEqual([]);
  });
});

describe("webhook account upserts", () => {
  beforeEach(async () => {
    await resetMembersAndSections();
    await resetAccessTables();
  });

  it("only refreshes display fields of existing accounts", async () => {
    const full = scannedAccount("9", {
      isBot: true,
      isOwner: true,
      matchHints: [{ field: "email", value: "9@x.pl", authoritative: true }],
      metadata: { joinedAt: "x" },
    });
    await applyMembershipChanges("discord", [
      { kind: "account", account: full },
    ]);
    await applyMembershipChanges("discord", [
      { kind: "account", account: scannedAccount("9", { handle: "renamed" }) },
    ]);
    const account = await db.query.externalAccount.findFirst({
      where: eq(externalAccount.externalId, "9"),
    });
    expect(account).toMatchObject({
      handle: "renamed",
      isBot: true,
      isOwner: true,
      matchHints: full.matchHints,
      metadata: { joinedAt: "x" },
    });
  });
});

describe("external account invariant", () => {
  beforeEach(async () => {
    await resetMembersAndSections();
    await resetAccessTables();
  });

  it("unlinking turns an account into an unknown one, also when the member is deleted", async () => {
    const provider = createFakeProvider("discord");
    const first = await createTestMember("Pierwszy", "active");
    const second = await createTestMember("Drugi", "active");
    const firstAccount = await linkAccount(provider, first, "1", []);
    const secondAccount = await linkAccount(provider, second, "2", []);

    await db
      .update(externalAccount)
      .set({ memberId: null })
      .where(eq(externalAccount.id, firstAccount));
    await db.delete(member).where(eq(member.id, second));

    const accounts = await db.query.externalAccount.findMany();
    expect(
      accounts
        .map(({ id, memberId, disposition, linkSource }) => [
          id === firstAccount ? "first" : id === secondAccount ? "second" : id,
          memberId,
          disposition,
          linkSource,
        ])
        .toSorted((a, b) => String(a[0]).localeCompare(String(b[0]))),
    ).toEqual([
      ["first", null, "unmatched", null],
      ["second", null, "unmatched", null],
    ]);
  });

  it("rejects a linked account without a member", async () => {
    await expect(
      db.insert(externalAccount).values({
        provider: "discord",
        externalId: "x",
        disposition: "linked",
      }),
    ).rejects.toThrow();
  });
});

describe("rules of deleted subjects", () => {
  beforeEach(async () => {
    await resetAccessTables();
  });

  it("are ignored and can be removed with their subject", async () => {
    const sections = await resetMembersAndSections();
    await insertRule(discordRole("backend"), {
      subjectType: "section",
      subjectId: sections.Backend,
    });
    await insertRule(discordRole("frontend"), {
      subjectType: "section",
      subjectId: sections.Frontend,
    });

    await db.delete(section).where(eq(section.id, sections.Backend));
    const rules = await loadAccessRules(db);
    expect(rules.map(({ target }) => target.id)).toEqual(["frontend"]);

    await deleteRulesForSubject(db, "section", sections.Backend);
    const stored = await db.select().from(accessRule);
    expect(stored.map(({ targetId }) => targetId)).toEqual(["frontend"]);
  });
});

describe("scan bookkeeping", () => {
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

  it("finds the last successful scan and fails interrupted ones", async () => {
    expect(await getLastSuccessfulScan("discord")).toBeNull();
    const [stale] = await db
      .insert(accessScan)
      .values({
        provider: "discord",
        kind: "full",
        startedAt: new Date(Date.now() - 3_600_000),
      })
      .returning();

    const outcome = await runAccessScan(provider);
    provider.scanError = new Error("boom");
    await runAccessScan(provider);

    const last = await getLastSuccessfulScan("discord");
    expect(last?.id).toBe(outcome.scanId);
    const interrupted = await db.query.accessScan.findFirst({
      where: eq(accessScan.id, stale.id),
    });
    expect(interrupted?.status).toBe("failed");
  });
});
