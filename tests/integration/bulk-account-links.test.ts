import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  commitBulkAccountLinks,
  previewBulkAccountLinks,
} from "@/actions/access";
import { db } from "@/db";
import { accessEvent, externalAccount } from "@/db/schema/access";
import { githubActivityEvent, projectRepository } from "@/db/schema/github";
import { member } from "@/db/schema/members";
import { project } from "@/db/schema/projects";

import { createTestMember, resetAccessTables } from "./access-helpers";
import { getAdminMemberId, resetMembersAndSections } from "./helpers";

const viewer = vi.hoisted(() => ({ loggedIn: true }));
vi.mock("@/lib/current-member", () => ({
  getCurrentMember: async () =>
    viewer.loggedIn ? { id: await getAdminMemberId() } : null,
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/access/providers/registry", () => ({
  listAccessProviders: () => [],
  getAccessProvider: vi.fn(),
}));

async function addAccount(
  externalId: string,
  values: Partial<typeof externalAccount.$inferInsert> = {},
) {
  const [account] = await db
    .insert(externalAccount)
    .values({
      provider: "discord",
      externalId,
      handle: `login-${externalId}`,
      ...values,
    })
    .returning();
  return account.id;
}

async function linkedMember(accountId: string) {
  const account = await db.query.externalAccount.findFirst({
    where: eq(externalAccount.id, accountId),
  });
  return account?.memberId;
}

describe("bulk account linking", () => {
  beforeEach(async () => {
    viewer.loggedIn = true;
    await resetAccessTables();
    await resetMembersAndSections();
  });

  describe.each(["discord", "github"] as const)(
    "bulk %s linking",
    (provider) => {
      const addProviderAccount = async (
        externalId: string,
        values: Partial<typeof externalAccount.$inferInsert> = {},
      ) => addAccount(externalId, { provider, ...values });

      it("previews without writes and commits the whole batch with audit events", async () => {
        const first = await createTestMember("Jan Kowalski", "active");
        const second = await createTestMember("Anna Nowak", "active");
        const a = await addProviderAccount("a");
        const b = await addProviderAccount("b");
        const input = {
          links: [
            { accountId: a, memberId: first },
            { accountId: b, memberId: second },
          ],
        };
        await previewBulkAccountLinks(provider, input);
        expect(await linkedMember(a)).toBeNull();
        expect(await linkedMember(b)).toBeNull();
        expect(await db.select().from(accessEvent)).toHaveLength(0);
        await commitBulkAccountLinks(provider, input, {});
        expect(await linkedMember(a)).toBe(first);
        expect(await linkedMember(b)).toBe(second);
        const profile = await db.query.member.findFirst({
          where: eq(member.id, first),
        });
        expect(profile?.githubUsername).toBe(
          provider === "github" ? "login-a" : null,
        );
        const events = await db.select().from(accessEvent);
        expect(events.filter(({ action }) => action === "link")).toHaveLength(
          2,
        );
      });

      it("rolls back earlier rows when a later row would replace an existing link", async () => {
        const first = await createTestMember("Jan Kowalski", "active");
        const second = await createTestMember("Anna Nowak", "active");
        const a = await addProviderAccount("a");
        const b = await addProviderAccount("b");
        const existing = await addProviderAccount("existing", {
          memberId: second,
          disposition: "linked",
          linkSource: "manual",
        });
        await expect(
          commitBulkAccountLinks(
            provider,
            {
              links: [
                { accountId: a, memberId: first },
                { accountId: b, memberId: second },
              ],
            },
            {},
          ),
        ).rejects.toThrow("ma już powiązane konto");
        expect(await linkedMember(a)).toBeNull();
        expect(await linkedMember(b)).toBeNull();
        expect(await linkedMember(existing)).toBe(second);
        expect(await db.select().from(accessEvent)).toHaveLength(0);
      });

      it.each([
        { isBot: true },
        { disposition: "ignored" as const },
        {
          provider:
            provider === "discord" ? ("github" as const) : ("discord" as const),
        },
      ])("rejects ineligible accounts: %j", async (values) => {
        const memberId = await createTestMember("Jan Kowalski", "active");
        const accountId = await addProviderAccount("a", values);
        await expect(
          commitBulkAccountLinks(
            provider,
            { links: [{ accountId, memberId }] },
            {},
          ),
        ).rejects.toThrow("Lista kont się zmieniła");
        expect(await linkedMember(accountId)).toBeNull();
      });

      it("revalidates accounts between preview and commit", async () => {
        const memberId = await createTestMember("Jan Kowalski", "active");
        const otherMemberId = await createTestMember("Anna Nowak", "active");
        const accountId = await addProviderAccount("a");
        const input = { links: [{ accountId, memberId }] };
        await previewBulkAccountLinks(provider, input);
        await db
          .update(externalAccount)
          .set({ memberId: otherMemberId, disposition: "linked" })
          .where(eq(externalAccount.id, accountId));
        await expect(
          commitBulkAccountLinks(provider, input, {}),
        ).rejects.toThrow("Lista kont się zmieniła");
        expect(await linkedMember(accountId)).toBe(otherMemberId);
      });

      it("rejects unsupported providers", async () => {
        const input = { links: [{ accountId: "a", memberId: "b" }] };
        await expect(
          previewBulkAccountLinks("google_drive" as typeof provider, input),
        ).rejects.toThrow();
      });

      it("requires authentication for preview and commit", async () => {
        viewer.loggedIn = false;
        const input = { links: [{ accountId: "a", memberId: "b" }] };
        await expect(previewBulkAccountLinks(provider, input)).rejects.toThrow(
          "Unauthorized",
        );
        await expect(
          commitBulkAccountLinks(provider, input, {}),
        ).rejects.toThrow("Unauthorized");
      });
    },
  );

  describe("bulk GitHub profile updates", () => {
    let projectId: string | undefined;
    afterEach(async () => {
      if (projectId !== undefined) {
        await db.delete(project).where(eq(project.id, projectId));
        projectId = undefined;
      }
    });

    it("does not overwrite a login owned by another member", async () => {
      const first = await createTestMember("Jan Kowalski", "active");
      const second = await createTestMember("Anna Nowak", "active");
      const owner = await createTestMember("Adam Nowak", "active");
      await db
        .update(member)
        .set({ githubUsername: "LOGIN-B" })
        .where(eq(member.id, owner));
      const a = await addAccount("a", { provider: "github" });
      const b = await addAccount("b", { provider: "github" });
      await expect(
        commitBulkAccountLinks(
          "github",
          {
            links: [
              { accountId: a, memberId: first },
              { accountId: b, memberId: second },
            ],
          },
          {},
        ),
      ).rejects.toThrow("login jest już zapisany");
      expect(await linkedMember(a)).toBeNull();
      const profile = await db.query.member.findFirst({
        where: eq(member.id, first),
      });
      expect(profile?.githubUsername).toBeNull();
      expect(await db.select().from(accessEvent)).toHaveLength(0);
    });

    it("rejects email-only invitations with a readable error", async () => {
      const memberId = await createTestMember("Jan Kowalski", "active");
      const accountId = await addAccount("email:jan@example.com", {
        provider: "github",
        handle: null,
      });
      await expect(
        commitBulkAccountLinks(
          "github",
          { links: [{ accountId, memberId }] },
          {},
        ),
      ).rejects.toThrow("nie ma loginu GitHub");
      expect(await linkedMember(accountId)).toBeNull();
    });

    it("previews, rolls back and commits historical activity with the links", async () => {
      const first = await createTestMember("Jan Kowalski", "active");
      const second = await createTestMember("Anna Nowak", "active");
      const a = await addAccount("a", { provider: "github" });
      const b = await addAccount("b", { provider: "github", isBot: true });
      const [proj] = await db
        .insert(project)
        .values({ name: "Bulk linking", slug: "bulk-linking" })
        .returning();
      projectId = proj.id;
      const [repo] = await db
        .insert(projectRepository)
        .values({
          projectId,
          githubRepoFullName: "solvro/bulk",
          githubRepoId: "bulk-test",
        })
        .returning();
      const [activity] = await db
        .insert(githubActivityEvent)
        .values({
          projectId,
          projectRepositoryId: repo.id,
          githubLogin: "LOGIN-A",
          type: "commit",
          externalId: "abc",
          occurredAt: new Date(),
          url: "https://github.com/solvro/bulk/commit/abc",
        })
        .returning();
      const activityMember = async () => {
        const row = await db.query.githubActivityEvent.findFirst({
          where: eq(githubActivityEvent.id, activity.id),
        });
        return row?.memberId;
      };
      const input = { links: [{ accountId: a, memberId: first }] };
      await previewBulkAccountLinks("github", input);
      expect(await activityMember()).toBeNull();
      const profile = await db.query.member.findFirst({
        where: eq(member.id, first),
      });
      expect(profile?.githubUsername).toBeNull();
      await expect(
        commitBulkAccountLinks(
          "github",
          { links: [...input.links, { accountId: b, memberId: second }] },
          {},
        ),
      ).rejects.toThrow("Lista kont się zmieniła");
      expect(await activityMember()).toBeNull();
      expect(await linkedMember(a)).toBeNull();
      await commitBulkAccountLinks("github", input, {});
      expect(await activityMember()).toBe(first);
    });
  });
});
