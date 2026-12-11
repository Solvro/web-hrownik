import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";

import { db } from "@/db";
import { accessScan, accessTarget, externalAccount } from "@/db/schema/access";
import { member } from "@/db/schema/members";
import { loadGithubLoginCheck } from "@/lib/access/providers/github-warnings";

import { createTestMember, resetAccessTables } from "./access-helpers";
import { resetMembersAndSections } from "./helpers";

async function setLogin(memberId: string, login: string) {
  await db
    .update(member)
    .set({ githubUsername: login })
    .where(eq(member.id, memberId));
}

async function insertOrgTarget(
  metadata: Record<string, unknown>,
  deletedAt: Date | null = null,
  externalId = "solvro",
) {
  await db.insert(accessTarget).values({
    provider: "github",
    kind: "github_org",
    externalId,
    label: externalId,
    metadata,
    deletedAt,
  });
}

async function insertScan(
  finishedAt: Date,
  overrides: Partial<typeof accessScan.$inferInsert> = {},
) {
  await db.insert(accessScan).values({
    provider: "github",
    kind: "full",
    status: "succeeded",
    startedAt: finishedAt,
    finishedAt,
    ...overrides,
  });
}

describe("loadGithubLoginCheck", () => {
  beforeEach(async () => {
    await resetAccessTables();
    await resetMembersAndSections();
  });

  it("is unknown before any scan stored the result", async () => {
    expect(await loadGithubLoginCheck()).toBeNull();
    await insertOrgTarget({});
    expect(await loadGithubLoginCheck()).toBeNull();
  });

  it("marks unlinked members with a missing login, ignoring case and spaces", async () => {
    const ghost = await createTestMember("Duch", "active");
    const fine = await createTestMember("Dobry", "active");
    const noLogin = await createTestMember("Bez", "active");
    await setLogin(ghost, "  GhOst ");
    await setLogin(fine, "fine");
    await setLogin(noLogin, "   ");
    await insertOrgTarget({ missingLogins: ["ghost"] });

    const result = await loadGithubLoginCheck();
    expect(result).toEqual({ invalidIds: [ghost], checkedAt: null });
  });

  it("never marks linked members and includes inactive ones", async () => {
    const linked = await createTestMember("Powiązany", "active");
    const inactive = await createTestMember("Nieaktywny", "inactive");
    await setLogin(linked, "ghost");
    await setLogin(inactive, "ghost");
    await db.insert(externalAccount).values({
      provider: "github",
      externalId: "1",
      handle: "ghost",
      memberId: linked,
      disposition: "linked",
      linkSource: "manual",
    });
    await insertOrgTarget({ missingLogins: ["ghost"] });

    const result = await loadGithubLoginCheck();
    expect(result?.invalidIds).toEqual([inactive]);
  });

  it("ignores a deleted organization target", async () => {
    const ghost = await createTestMember("Duch", "active");
    await setLogin(ghost, "ghost");
    await insertOrgTarget({ missingLogins: ["ghost"] }, new Date(), "stara");
    expect(await loadGithubLoginCheck()).toBeNull();

    await insertOrgTarget({ missingLogins: [] }, null, "nowa");
    expect(await loadGithubLoginCheck()).toEqual({
      invalidIds: [],
      checkedAt: null,
    });
  });

  it("reports the latest succeeded full scan as checkedAt", async () => {
    await insertOrgTarget({ missingLogins: [] });
    const older = new Date("2026-01-01T10:00:00Z");
    const latest = new Date("2026-01-02T10:00:00Z");
    const later = new Date("2026-01-03T10:00:00Z");
    await insertScan(older);
    await insertScan(latest);
    await insertScan(later, { status: "failed" });
    await insertScan(later, { kind: "member" });
    await insertScan(later, { provider: "discord" });

    const result = await loadGithubLoginCheck();
    expect(result?.checkedAt).toEqual(latest);
  });
});
