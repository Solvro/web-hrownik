import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { createMember } from "@/actions/members";
import { db } from "@/db";
import { accessTarget } from "@/db/schema/access";
import { recordGithubLoginCheck } from "@/lib/access/providers/github-missing-logins";
import type { MemberFormValues } from "@/lib/schemas/members";

import { resetAccessTables } from "./access-helpers";
import { resetMembersAndSections } from "./helpers";

const resolution = vi.hoisted(() => ({
  value: { account: null, unavailable: false } as {
    account: unknown;
    unavailable: boolean;
  },
}));
vi.mock("@/lib/access/providers/github-identity", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@/lib/access/providers/github-identity")
  >()),
  resolveGithubAccount: async () => await Promise.resolve(resolution.value),
}));
vi.mock("@/lib/integrations/github", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/integrations/github")>()),
  isGithubConfigured: () => true,
}));
vi.mock("@/lib/current-member", async () => {
  const { getAdminMemberId: adminId } = await import("./helpers");
  return { getCurrentMember: async () => ({ id: await adminId() }) };
});
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));

async function insertOrg(
  metadata: Record<string, unknown>,
  deletedAt: Date | null = null,
  externalId = "org",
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

async function metadataOf(externalId = "org") {
  const row = await db.query.accessTarget.findFirst({
    where: eq(accessTarget.externalId, externalId),
  });
  return row?.metadata;
}

function memberForm(githubUsername: string): MemberFormValues {
  return {
    fullName: "Nowa Osoba",
    status: "new",
    emails: [
      { email: `${githubUsername.toLowerCase()}@example.com`, kind: "login" },
    ],
    roleAssignments: [],
    githubUsername,
  };
}

describe("recordGithubLoginCheck", () => {
  beforeEach(async () => {
    await resetAccessTables();
  });

  it("adds a normalized login once, keeping the list sorted", async () => {
    await insertOrg({ missingLogins: ["zed"], repoPermissions: true, x: 1 });
    await recordGithubLoginCheck(db, " Alice ", false);
    await recordGithubLoginCheck(db, "ALICE", false);
    await recordGithubLoginCheck(db, "zed", false);
    expect(await metadataOf()).toEqual({
      missingLogins: ["alice", "zed"],
      repoPermissions: true,
      x: 1,
    });
  });

  it("removes a login that exists, leaving other keys alone", async () => {
    await insertOrg({
      missingLogins: ["alice", "bob"],
      repoPermissions: false,
    });
    await recordGithubLoginCheck(db, "Alice", true);
    await recordGithubLoginCheck(db, "unknown", true);
    expect(await metadataOf()).toEqual({
      missingLogins: ["bob"],
      repoPermissions: false,
    });
  });

  it("does nothing before the first scan stored a list", async () => {
    await insertOrg({ repoPermissions: true });
    await recordGithubLoginCheck(db, "alice", false);
    await recordGithubLoginCheck(db, "alice", true);
    expect(await metadataOf()).toEqual({ repoPermissions: true });
  });

  it("ignores deleted targets and blank logins", async () => {
    await insertOrg({ missingLogins: [] }, new Date());
    await insertOrg({ missingLogins: ["a"] }, null, "live");
    await recordGithubLoginCheck(db, "alice", false);
    await recordGithubLoginCheck(db, "  ", false);
    expect(await metadataOf()).toEqual({ missingLogins: [] });
    expect(await metadataOf("live")).toEqual({
      missingLogins: ["a", "alice"],
    });
  });
});

describe("createMember", () => {
  beforeEach(async () => {
    await resetAccessTables();
    await resetMembersAndSections();
    await insertOrg({ missingLogins: ["old"], repoPermissions: true });
  });

  it("flags a login GitHub doesn't know and unflags one that exists", async () => {
    resolution.value = { account: null, unavailable: false };
    await createMember(memberForm("Typo-Login"));
    expect(await metadataOf()).toMatchObject({
      missingLogins: ["old", "typo-login"],
    });

    resolution.value = {
      account: { externalId: "1", handle: "old", avatarUrl: null },
      unavailable: false,
    };
    await createMember(memberForm("old"));
    expect(await metadataOf()).toMatchObject({
      missingLogins: ["typo-login"],
      repoPermissions: true,
    });
  });

  it("changes nothing when GitHub couldn't be asked", async () => {
    resolution.value = { account: null, unavailable: true };
    await createMember(memberForm("typo"));
    expect(await metadataOf()).toEqual({
      missingLogins: ["old"],
      repoPermissions: true,
    });
  });
});
