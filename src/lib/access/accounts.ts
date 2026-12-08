import { and, eq, ne } from "drizzle-orm";

import type { DatabaseExecutor } from "@/db";
import { externalAccount } from "@/db/schema/access";
import { member } from "@/db/schema/members";
import type { AccountLinkInput } from "@/lib/schemas/access";

import { recordAccessEvent } from "./audit";

type AccountRow = typeof externalAccount.$inferSelect;

function snapshotOf(account: AccountRow) {
  return {
    accountId: account.id,
    externalId: account.externalId,
    handle: account.handle,
    displayName: account.displayName,
  };
}

async function resolveAccount(
  executor: DatabaseExecutor,
  input: AccountLinkInput,
): Promise<AccountRow> {
  if ("accountId" in input) {
    const account = await executor.query.externalAccount.findFirst({
      where: eq(externalAccount.id, input.accountId),
    });
    if (account === undefined) {
      throw new Error("Nie znaleziono konta.");
    }
    return account;
  }
  const { newAccount } = input;
  const existing = await executor.query.externalAccount.findFirst({
    where: and(
      eq(externalAccount.provider, newAccount.provider),
      eq(externalAccount.externalId, newAccount.externalId),
    ),
  });
  if (existing !== undefined) {
    return existing;
  }
  const [created] = await executor
    .insert(externalAccount)
    .values({
      provider: newAccount.provider,
      externalId: newAccount.externalId,
      handle: newAccount.handle,
      displayName: newAccount.displayName,
    })
    .returning();
  return created;
}

/**
 * Links an account to a member, unlinking the member's previous account on
 * that platform (an account swap). Database only, so it can run inside
 * `previewAccessChanges` / `commitWithAccessChanges`, whose diff shows the
 * old account's cleanup and the new account's grants.
 */
export async function linkAccountToMember(
  executor: DatabaseExecutor,
  input: AccountLinkInput,
  memberId: string,
  actorMemberId: string | null,
  linkSource: "manual" | "oauth" = "manual",
): Promise<{ accountId: string; previousAccountId: string | null }> {
  const memberRow = await executor.query.member.findFirst({
    where: eq(member.id, memberId),
  });
  if (memberRow === undefined) {
    throw new Error("Nie znaleziono członka.");
  }
  const account = await resolveAccount(executor, input);
  if (account.memberId === memberId) {
    return { accountId: account.id, previousAccountId: null };
  }
  if (account.memberId !== null) {
    throw new Error(
      "To konto jest już powiązane z innym członkiem. Najpierw je odłącz.",
    );
  }

  const previous = await executor.query.externalAccount.findFirst({
    where: and(
      eq(externalAccount.provider, account.provider),
      eq(externalAccount.memberId, memberId),
      ne(externalAccount.id, account.id),
    ),
  });
  if (previous !== undefined) {
    await executor
      .update(externalAccount)
      .set({ memberId: null, disposition: "unmatched", linkSource: null })
      .where(eq(externalAccount.id, previous.id));
    await recordAccessEvent(executor, {
      provider: previous.provider,
      action: "unlink",
      externalAccountId: previous.id,
      memberId,
      subjectSnapshot: {
        memberName: memberRow.fullName,
        account: snapshotOf(previous),
      },
      triggeredByMemberId: actorMemberId,
    });
  }

  await executor
    .update(externalAccount)
    .set({
      memberId,
      disposition: "linked",
      linkSource,
      ignoreReason: null,
    })
    .where(eq(externalAccount.id, account.id));
  await recordAccessEvent(executor, {
    provider: account.provider,
    action: "link",
    externalAccountId: account.id,
    memberId,
    subjectSnapshot: {
      memberName: memberRow.fullName,
      account: snapshotOf(account),
    },
    triggeredByMemberId: actorMemberId,
  });
  return { accountId: account.id, previousAccountId: previous?.id ?? null };
}
