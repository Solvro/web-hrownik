import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { db } from "@/db";
import {
  accessEvent,
  accessScan,
  accessTarget,
  externalAccount,
} from "@/db/schema/access";
import { member } from "@/db/schema/members";
import { withProviderLock } from "@/lib/access/locks";
import {
  registerAccessProvider,
  unregisterAccessProvider,
} from "@/lib/access/providers/registry";
import { runAccessScan } from "@/lib/access/scan";

import { discordRole } from "../fixtures/access";
import type { FakeProvider } from "../fixtures/fake-access-provider";
import {
  createFakeProvider,
  scannedAccount,
  scannedMembership,
} from "../fixtures/fake-access-provider";
import {
  createTestMember,
  membershipsOf,
  resetAccessTables,
} from "./access-helpers";
import { resetMembersAndSections } from "./helpers";

function target(kind: "discord_role" | "github_team", externalId: string) {
  return {
    kind,
    externalId,
    label: `Cel ${externalId}`,
    parentExternalId: null,
    metadata: {},
    manageable: true,
  };
}

async function membershipsOfAccount(externalId: string) {
  const account = await accountByExternalId(externalId);
  return membershipsOf(account.id);
}

async function memberWithLogin(fullName: string, githubUsername: string) {
  const [created] = await db
    .insert(member)
    .values({ fullName, status: "active", githubUsername })
    .returning();
  return created.id;
}

function loginHint(login: string) {
  return [
    { field: "githubUsername" as const, value: login, authoritative: true },
  ];
}

async function accountByExternalId(externalId: string) {
  const account = await db.query.externalAccount.findFirst({
    where: eq(externalAccount.externalId, externalId),
  });
  if (account === undefined) {
    throw new Error(`No account ${externalId}`);
  }
  return account;
}

describe("runAccessScan", () => {
  let provider: FakeProvider;

  beforeEach(async () => {
    await resetMembersAndSections();
    await resetAccessTables();
    provider = createFakeProvider("discord");
    provider.platform = {
      accounts: [scannedAccount("1"), scannedAccount("2", { isBot: true })],
      memberships: [
        scannedMembership("1", provider.root),
        scannedMembership("1", discordRole("r1")),
        scannedMembership("2", provider.root),
      ],
      targets: [target("discord_role", "r1"), target("discord_role", "r2")],
    };
    registerAccessProvider(provider);
  });

  afterEach(() => {
    unregisterAccessProvider(provider.key);
  });

  it("stores the complete snapshot", async () => {
    const outcome = await runAccessScan(provider);
    expect(outcome.status).toBe("succeeded");
    expect(outcome.stats).toMatchObject({
      accounts: 2,
      memberships: 3,
      targets: 2,
      linked: 0,
      fake: 1,
    });

    const first = await accountByExternalId("1");
    expect(first.disposition).toBe("unmatched");
    expect(await membershipsOf(first.id)).toEqual([
      "discord_guild:guild:member",
      "discord_role:r1:member",
    ]);
    const bot = await accountByExternalId("2");
    expect(bot.isBot).toBe(true);

    const scan = await db.query.accessScan.findFirst({
      where: eq(accessScan.id, outcome.scanId),
    });
    expect(scan).toMatchObject({ status: "succeeded", kind: "full" });
    expect(scan?.finishedAt).not.toBeNull();
  });

  it("deduplicates accounts from multiple sources and keeps the first profile", async () => {
    provider.platform.accounts.push(
      scannedAccount("1", { handle: "repo-only" }),
    );
    const outcome = await runAccessScan(provider);
    expect(outcome.status).toBe("succeeded");
    expect(outcome.stats.accounts).toBe(2);
    expect((await accountByExternalId("1")).handle).toBe("user-1");
  });

  it("deduplicates overlapping membership observations before upserting", async () => {
    const active = scannedMembership("1", discordRole("r1"), {
      level: "member",
    });
    provider.platform.accounts.push(
      scannedAccount("1", { handle: "repo-only" }),
    );
    provider.platform.memberships.push(
      active,
      { ...active },
      { ...active, state: "invited", externalRef: "invite" },
      { ...active, state: "invite_failed", detail: "Zaproszenie wygasło." },
    );

    // Exercise both an initial snapshot and a repeated refresh.
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const outcome = await runAccessScan(provider);
      expect(outcome.status).toBe("succeeded");
      expect(outcome.stats).toMatchObject({ accounts: 2, memberships: 3 });
      const account = await accountByExternalId("1");
      expect(account.handle).toBe("user-1");
      expect(await membershipsOf(account.id)).toEqual([
        "discord_guild:guild:member",
        "discord_role:r1:member",
      ]);
    }
  });

  it("replaces the previous snapshot and marks vanished targets", async () => {
    await runAccessScan(provider);
    provider.platform.memberships = [scannedMembership("1", provider.root)];
    provider.platform.targets = [target("discord_role", "r1")];
    provider.platform.accounts[0].handle = "renamed";

    await runAccessScan(provider);

    const first = await accountByExternalId("1");
    expect(first.handle).toBe("renamed");
    expect(await membershipsOf(first.id)).toEqual([
      "discord_guild:guild:member",
    ]);
    expect(await membershipsOfAccount("2")).toEqual([]);
    const targets = await db.query.accessTarget.findMany();
    expect(
      targets.map(({ externalId, deletedAt }) => [
        externalId,
        deletedAt !== null,
      ]),
    ).toEqual(
      expect.arrayContaining([
        ["r1", false],
        ["r2", true],
      ]),
    );
  });

  it("keeps the previous snapshot when a scan fails part-way", async () => {
    await runAccessScan(provider);
    provider.platform.memberships = [];
    provider.scanError = new Error("Discord API 500");

    const outcome = await runAccessScan(provider);

    expect(outcome).toMatchObject({
      status: "failed",
      error: "Discord API 500",
    });
    const first = await accountByExternalId("1");
    expect(await membershipsOf(first.id)).toEqual([
      "discord_guild:guild:member",
      "discord_role:r1:member",
    ]);
    const scan = await db.query.accessScan.findFirst({
      where: eq(accessScan.id, outcome.scanId),
    });
    expect(scan).toMatchObject({ status: "failed", error: "Discord API 500" });
  });

  it("marks targets deleted when a scanned kind comes back empty", async () => {
    await runAccessScan(provider);
    provider.platform.targets = [];
    provider.platform.scannedTargetKinds = ["discord_role"];
    await runAccessScan(provider);
    const roles = await db.query.accessTarget.findMany({
      where: eq(accessTarget.kind, "discord_role"),
    });
    expect(roles.length).toBeGreaterThan(0);
    expect(roles.every(({ deletedAt }) => deletedAt !== null)).toBe(true);
  });

  it("skips an account scan without any accounts", async () => {
    const outcome = await runAccessScan(provider, { accountExternalIds: [] });
    expect(outcome.status).toBe("skipped");
    expect(provider.scans).toBe(0);
  });

  it("refreshes only the member's accounts in a member scan", async () => {
    const memberId = await createTestMember("Jan Kowalski", "active");
    await runAccessScan(provider);
    await db
      .update(externalAccount)
      .set({ memberId, disposition: "linked", linkSource: "manual" })
      .where(eq(externalAccount.externalId, "1"));
    provider.platform.memberships = [scannedMembership("2", discordRole("r2"))];

    const outcome = await runAccessScan(provider, { memberId });

    expect(outcome.status).toBe("succeeded");
    expect(await membershipsOfAccount("1")).toEqual([]);
    // Not in scope, so untouched although it changed on the platform.
    expect(await membershipsOfAccount("2")).toEqual([
      "discord_guild:guild:member",
    ]);
    // A member scan doesn't mark targets as deleted.
    const r2 = await db.query.accessTarget.findFirst({
      where: eq(accessTarget.externalId, "r2"),
    });
    expect(r2?.deletedAt).toBeNull();
  });

  it("skips while another scan or batch holds the provider lock", async () => {
    const blocker = Promise.withResolvers<boolean>();
    const acquired = Promise.withResolvers<boolean>();
    const held = withProviderLock(provider.key, 0, async () => {
      acquired.resolve(true);
      await blocker.promise;
    });
    await acquired.promise;

    const outcome = await runAccessScan(provider);
    blocker.resolve(true);
    await held;

    expect(outcome.status).toBe("skipped");
    expect(provider.scans).toBe(0);
    const scan = await db.query.accessScan.findFirst({
      where: eq(accessScan.id, outcome.scanId),
    });
    expect(scan?.status).toBe("skipped");
  });

  it("refuses to scan an unconfigured provider", async () => {
    provider.configured = false;
    const outcome = await runAccessScan(provider);
    expect(outcome.status).toBe("failed");
    expect(provider.scans).toBe(0);
  });
});

describe("runAccessScan — matching", () => {
  let provider: FakeProvider;

  beforeEach(async () => {
    await resetMembersAndSections();
    await resetAccessTables();
    provider = createFakeProvider("github");
    registerAccessProvider(provider);
  });

  afterEach(() => {
    unregisterAccessProvider(provider.key);
  });

  it("links an account resolved from a unique login", async () => {
    const memberId = await memberWithLogin("Jan Kowalski", "JanK");
    provider.platform.accounts = [
      scannedAccount("101", { handle: "jank", matchHints: loginHint("jank") }),
    ];
    provider.platform.memberships = [scannedMembership("101", provider.root)];
    provider.platform.targets = [target("github_team", "kn-solvro")];

    const outcome = await runAccessScan(provider);

    expect(outcome.stats.linked).toBe(1);
    const account = await accountByExternalId("101");
    expect(account).toMatchObject({
      memberId,
      disposition: "linked",
      linkSource: "matched",
    });
    const events = await db.query.accessEvent.findMany({
      where: eq(accessEvent.externalAccountId, account.id),
    });
    expect(events.map(({ action }) => action)).toEqual(["link"]);
  });

  it("leaves a login shared by two members for the board", async () => {
    await memberWithLogin("Pierwszy", "dup");
    await memberWithLogin("Drugi", "DUP");
    provider.platform.accounts = [
      scannedAccount("102", { matchHints: loginHint("dup") }),
    ];

    await runAccessScan(provider);

    expect(await accountByExternalId("102")).toMatchObject({
      memberId: null,
      disposition: "unmatched",
    });
  });

  it("does not link a second account to a member who has one", async () => {
    const memberId = await memberWithLogin("Jan Kowalski", "jank");
    provider.platform.accounts = [
      scannedAccount("103", { matchHints: loginHint("other") }),
      scannedAccount("104", { matchHints: loginHint("jank") }),
    ];
    await db.insert(externalAccount).values({
      provider: "github",
      externalId: "103",
      memberId,
      disposition: "linked",
      linkSource: "manual",
    });

    await runAccessScan(provider);

    const matched = await accountByExternalId("104");
    const manual = await accountByExternalId("103");
    expect(matched.memberId).toBeNull();
    expect(manual.memberId).toBe(memberId);
  });
});
