import type { Octokit } from "@octokit/rest";
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { db } from "@/db";
import { externalAccount } from "@/db/schema/access";
import { githubActivityEvent, projectRepository } from "@/db/schema/github";
import { member } from "@/db/schema/members";
import { project } from "@/db/schema/projects";
import { linkAccountToMember } from "@/lib/access/accounts";
import { upsertAccounts } from "@/lib/access/scan";
import { applyMembershipChanges } from "@/lib/access/webhooks";
import { syncProjectRepositoryActivity } from "@/lib/integrations/github-activity";
import { findMemberIdByGithubLogin } from "@/lib/integrations/github-members";
import { memberForWebhookUser } from "@/lib/integrations/github-webhooks/accounts";
import { updateMemberRecord } from "@/lib/members/update-member";

import { scannedAccount } from "../fixtures/fake-access-provider";
import { createTestMember, resetAccessTables } from "./access-helpers";
import { resetMembersAndSections } from "./helpers";

async function linkedMember() {
  const memberId = await createTestMember("Właściciel", "active");
  await db
    .update(member)
    .set({ githubUsername: "old" })
    .where(eq(member.id, memberId));
  await db.insert(externalAccount).values({
    provider: "github",
    externalId: "10",
    handle: "old",
    memberId,
    disposition: "linked",
    linkSource: "oauth",
  });
  return memberId;
}

describe("linked GitHub profile", () => {
  beforeEach(async () => {
    await resetAccessTables();
    await resetMembersAndSections();
  });

  it("mirrors a webhook rename while preserving the linked identity", async () => {
    const memberId = await linkedMember();
    await applyMembershipChanges("github", [
      { kind: "account", account: scannedAccount("10", { handle: "New" }) },
    ]);
    const profile1 = await db.query.member.findFirst({
      where: eq(member.id, memberId),
    });
    expect(profile1?.githubUsername).toBe("New");
    const linked = await db.query.externalAccount.findFirst({
      where: eq(externalAccount.externalId, "10"),
    });
    expect(linked?.memberId).toBe(memberId);
  });

  it("uses the linked handle before a conflicting older profile hint", async () => {
    const hintOwner = await createTestMember("Wskazówka", "active");
    await db
      .update(member)
      .set({ githubUsername: "new" })
      .where(eq(member.id, hintOwner));
    const memberId = await linkedMember();
    await db
      .update(externalAccount)
      .set({ handle: "new" })
      .where(eq(externalAccount.externalId, "10"));
    // Even before mirroring, the old profile value is no longer an identity.
    expect(await findMemberIdByGithubLogin("NEW")).toBe(memberId);
    expect(await findMemberIdByGithubLogin("old")).toBeNull();
  });

  it("uses the webhook author ID and refreshes the profile before the next scan", async () => {
    const memberId = await linkedMember();
    const hintOwner = await createTestMember("Wskazówka", "active");
    await db
      .update(member)
      .set({ githubUsername: "new" })
      .where(eq(member.id, hintOwner));
    expect(
      await memberForWebhookUser({
        id: 10,
        login: "new",
        avatar_url: "avatar",
        type: "User",
      }),
    ).toBe(memberId);
    const profile = await db.query.member.findFirst({
      where: eq(member.id, memberId),
    });
    expect(profile?.githubUsername).toBe("new");
    expect(
      await memberForWebhookUser({
        id: 11,
        login: "new",
        avatar_url: "avatar",
        type: "User",
      }),
    ).toBeNull();
  });

  it("uses stable author IDs during activity resync despite conflicting hints", async () => {
    const memberId = await linkedMember();
    const hintOwner = await createTestMember("Wskazówka", "active");
    const [p] = await db
      .insert(project)
      .values({ name: "Identity", slug: "identity-resync" })
      .returning();
    try {
      const [repo] = await db
        .insert(projectRepository)
        .values({
          projectId: p.id,
          githubRepoFullName: "solvro/identity",
          githubRepoId: "99",
        })
        .returning();
      const octokit = {
        rest: { repos: { listCommits: {} }, issues: { listForRepo: {} } },
        paginate: vi
          .fn()
          .mockResolvedValueOnce([])
          .mockResolvedValueOnce([
            {
              number: 1,
              user: { id: 10, login: "new" },
              created_at: new Date().toISOString(),
              html_url: "https://example.com",
              title: "Issue",
            },
          ]),
      } as unknown as Octokit;
      await syncProjectRepositoryActivity(
        { id: repo.id, projectId: p.id, githubRepoFullName: "solvro/identity" },
        octokit,
        new Map([["new", hintOwner]]),
      );
      const activity = await db.query.githubActivityEvent.findFirst({
        where: eq(githubActivityEvent.projectId, p.id),
      });
      expect(activity?.memberId).toBe(memberId);
    } finally {
      await db.delete(project).where(eq(project.id, p.id));
    }
  });

  it("does not overwrite a concurrent first link with a stale profile hint", async () => {
    const memberId = await createTestMember("Właściciel", "active");
    await db
      .update(member)
      .set({ githubUsername: "hint" })
      .where(eq(member.id, memberId));
    const ready = Promise.withResolvers<boolean>();
    const commit = Promise.withResolvers<boolean>();
    const linking = db.transaction(async (tx) => {
      await linkAccountToMember(
        tx,
        {
          newAccount: {
            provider: "github",
            externalId: "10",
            handle: "new",
            displayName: null,
          },
        },
        memberId,
        null,
      );
      ready.resolve(true);
      await commit.promise;
    });
    await ready.promise;
    const editing = db.transaction(async (tx) =>
      updateMemberRecord(tx, {
        memberId,
        values: { githubUsername: "hint" },
        fullAccess: true,
      }),
    );
    await new Promise((resolve) => setTimeout(resolve, 50));
    commit.resolve(true);
    await Promise.all([linking, editing]);
    const profile = await db.query.member.findFirst({
      where: eq(member.id, memberId),
    });
    expect(profile?.githubUsername).toBe("new");
  });

  it("does not overwrite a concurrent scan rename with a stale profile form", async () => {
    const memberId = await linkedMember();
    const ready = Promise.withResolvers<boolean>();
    const commit = Promise.withResolvers<boolean>();
    const scanning = db.transaction(async (tx) => {
      await upsertAccounts(
        tx,
        "github",
        [scannedAccount("10", { handle: "new" })],
        new Date(),
      );
      ready.resolve(true);
      await commit.promise;
    });
    await ready.promise;
    const editing = db.transaction(async (tx) =>
      updateMemberRecord(tx, {
        memberId,
        values: { githubUsername: "old", bio: "Opis" },
        fullAccess: true,
      }),
    );
    // Let the edit reach its lock while the scan owns the account and member.
    await new Promise((resolve) => setTimeout(resolve, 50));
    commit.resolve(true);
    await Promise.all([scanning, editing]);
    const profile2 = await db.query.member.findFirst({
      where: eq(member.id, memberId),
    });
    expect(profile2?.githubUsername).toBe("new");
  });
});
