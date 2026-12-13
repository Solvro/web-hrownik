import { and, eq, isNull, ne } from "drizzle-orm";

import type { DatabaseExecutor } from "@/db";
import { externalAccount } from "@/db/schema/access";
import { member } from "@/db/schema/members";
import type { AccountLinkInput } from "@/lib/schemas/access";

import { recordAccessEvent } from "./audit";
import { syncLinkedGithubProfiles } from "./github-profile";

const ALREADY_LINKED_MESSAGE =
  "To konto jest już powiązane z innym członkiem. Najpierw je odłącz.";

/** A link that cannot happen because of the current data (not a bug). */
export class AccountLinkConflictError extends Error {}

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
  // A concurrent link of the same new account may insert it first.
  const inserted = await executor
    .insert(externalAccount)
    .values({
      provider: newAccount.provider,
      externalId: newAccount.externalId,
      handle: newAccount.handle,
      displayName: newAccount.displayName,
    })
    .onConflictDoNothing({
      target: [externalAccount.provider, externalAccount.externalId],
    })
    .returning();
  if (inserted.length > 0) {
    return inserted[0];
  }
  const winner = await executor.query.externalAccount.findFirst({
    where: and(
      eq(externalAccount.provider, newAccount.provider),
      eq(externalAccount.externalId, newAccount.externalId),
    ),
  });
  if (winner === undefined) {
    throw new Error("Nie znaleziono konta.");
  }
  return winner;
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
    if ("newAccount" in input) {
      await executor
        .update(externalAccount)
        .set({
          handle: input.newAccount.handle,
          displayName: input.newAccount.displayName,
        })
        .where(eq(externalAccount.id, account.id));
    }
    await syncLinkedGithubProfiles(executor, [account.id], true);
    return { accountId: account.id, previousAccountId: null };
  }
  if (account.memberId !== null) {
    throw new AccountLinkConflictError(ALREADY_LINKED_MESSAGE);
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

  // Conditional, so of two concurrent links exactly one wins.
  const linked = await executor
    .update(externalAccount)
    .set({
      memberId,
      disposition: "linked",
      linkSource,
      ignoreReason: null,
      ...("newAccount" in input && {
        handle: input.newAccount.handle,
        displayName: input.newAccount.displayName,
      }),
    })
    .where(
      and(eq(externalAccount.id, account.id), isNull(externalAccount.memberId)),
    )
    .returning({ id: externalAccount.id });
  if (linked.length === 0) {
    throw new AccountLinkConflictError(ALREADY_LINKED_MESSAGE);
  }
  await syncLinkedGithubProfiles(executor, [account.id], true);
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
