import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  commitBulkDiscordLinks,
  previewBulkDiscordLinks,
} from "@/actions/access";
import { db } from "@/db";
import { accessEvent, externalAccount } from "@/db/schema/access";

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
    .values({ provider: "discord", externalId, ...values })
    .returning();
  return account.id;
}

async function linkedMember(accountId: string) {
  const account = await db.query.externalAccount.findFirst({
    where: eq(externalAccount.id, accountId),
  });
  return account?.memberId;
}

describe("bulk Discord linking", () => {
  beforeEach(async () => {
    viewer.loggedIn = true;
    await resetAccessTables();
    await resetMembersAndSections();
  });

  it("previews without writes and commits the whole batch with audit events", async () => {
    const first = await createTestMember("Jan Kowalski", "active");
    const second = await createTestMember("Anna Nowak", "active");
    const a = await addAccount("a");
    const b = await addAccount("b");
    const input = {
      links: [
        { accountId: a, memberId: first },
        { accountId: b, memberId: second },
      ],
    };
    await previewBulkDiscordLinks(input);
    expect(await linkedMember(a)).toBeNull();
    expect(await linkedMember(b)).toBeNull();
    expect(await db.select().from(accessEvent)).toHaveLength(0);
    await commitBulkDiscordLinks(input, {});
    expect(await linkedMember(a)).toBe(first);
    expect(await linkedMember(b)).toBe(second);
    const events = await db.select().from(accessEvent);
    expect(events.filter(({ action }) => action === "link")).toHaveLength(2);
  });

  it("rolls back earlier rows when a later row would replace an existing link", async () => {
    const first = await createTestMember("Jan Kowalski", "active");
    const second = await createTestMember("Anna Nowak", "active");
    const a = await addAccount("a");
    const b = await addAccount("b");
    const existing = await addAccount("existing", {
      memberId: second,
      disposition: "linked",
      linkSource: "manual",
    });
    await expect(
      commitBulkDiscordLinks(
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
    { provider: "github" as const },
  ])("rejects ineligible accounts: %j", async (values) => {
    const memberId = await createTestMember("Jan Kowalski", "active");
    const accountId = await addAccount("a", values);
    await expect(
      commitBulkDiscordLinks({ links: [{ accountId, memberId }] }, {}),
    ).rejects.toThrow("Lista kont się zmieniła");
    expect(await linkedMember(accountId)).toBeNull();
  });

  it("revalidates accounts between preview and commit", async () => {
    const memberId = await createTestMember("Jan Kowalski", "active");
    const otherMemberId = await createTestMember("Anna Nowak", "active");
    const accountId = await addAccount("a");
    const input = { links: [{ accountId, memberId }] };
    await previewBulkDiscordLinks(input);
    await db
      .update(externalAccount)
      .set({ memberId: otherMemberId, disposition: "linked" })
      .where(eq(externalAccount.id, accountId));
    await expect(commitBulkDiscordLinks(input, {})).rejects.toThrow(
      "Lista kont się zmieniła",
    );
    expect(await linkedMember(accountId)).toBe(otherMemberId);
  });

  it("requires authentication for preview and commit", async () => {
    viewer.loggedIn = false;
    const input = { links: [{ accountId: "a", memberId: "b" }] };
    await expect(previewBulkDiscordLinks(input)).rejects.toThrow(
      "Unauthorized",
    );
    await expect(commitBulkDiscordLinks(input, {})).rejects.toThrow(
      "Unauthorized",
    );
  });
});
