import { and, eq, inArray, isNotNull, isNull, notExists } from "drizzle-orm";

import type { DatabaseExecutor } from "@/db";
import { db } from "@/db";
import { accessEvent, externalAccount } from "@/db/schema/access";
import { member, memberEmail } from "@/db/schema/members";
import {
  isStudentEmail,
  normalizeGoogleEmail,
  pickStudentEmail,
  studentEmailFromIndex,
} from "@/lib/google-drive/emails";

import { targetKey } from "../catalog";
import { computeExpectedAccessForMembers } from "../expected";
import { loadMemberFacts } from "../facts";
import type { Discrepancy } from "../types";
import type { ProviderDiscrepancyContext } from "./types";

type EmailRow = typeof memberEmail.$inferSelect;

/** Members of `memberIds` without a Google address yet, with their e-mails. */
async function loadMembersWithoutAddress(
  executor: DatabaseExecutor,
  memberIds: readonly string[] | "all",
) {
  const withoutAccount = notExists(
    executor
      .select({ id: externalAccount.id })
      .from(externalAccount)
      .where(
        and(
          eq(externalAccount.provider, "google_drive"),
          eq(externalAccount.memberId, member.id),
        ),
      ),
  );
  const members = await executor
    .select({
      id: member.id,
      fullName: member.fullName,
      studentIndex: member.studentIndex,
    })
    .from(member)
    .where(
      and(
        memberIds === "all" ? undefined : inArray(member.id, [...memberIds]),
        withoutAccount,
      ),
    );
  if (members.length === 0) {
    return [];
  }
  const emails = await executor
    .select()
    .from(memberEmail)
    .where(
      inArray(
        memberEmail.memberId,
        members.map(({ id }) => id),
      ),
    );
  const byMember = Map.groupBy(emails, (row: EmailRow) => row.memberId);
  return members.map((row) => ({ ...row, emails: byMember.get(row.id) ?? [] }));
}

/** „account|member" pairs the board has taken apart; never joined again. */
async function loadUnlinkedPairs(
  executor: DatabaseExecutor,
): Promise<Set<string>> {
  const rows = await executor
    .select({
      accountId: accessEvent.externalAccountId,
      memberId: accessEvent.memberId,
    })
    .from(accessEvent)
    .where(
      and(
        eq(accessEvent.provider, "google_drive"),
        eq(accessEvent.action, "unlink"),
        isNotNull(accessEvent.externalAccountId),
        isNotNull(accessEvent.memberId),
      ),
    );
  return new Set(rows.map((row) => `${row.accountId}|${row.memberId}`));
}

/**
 * Gives members without a Google address their default one: an account
 * already on a drive under one of their e-mails (the student one first),
 * otherwise the student address from their e-mails. Only writes to HRownik.
 */
export async function ensureGoogleIdentities(
  executor: DatabaseExecutor,
  memberIds: readonly string[] | "all",
): Promise<void> {
  if (memberIds !== "all" && memberIds.length === 0) {
    return;
  }
  const members = await loadMembersWithoutAddress(executor, memberIds);
  if (members.length === 0) {
    return;
  }
  const accounts = await executor
    .select()
    .from(externalAccount)
    .where(eq(externalAccount.provider, "google_drive"));
  const byEmail = new Map(accounts.map((row) => [row.externalId, row]));
  const unlinked = await loadUnlinkedPairs(executor);

  for (const row of members) {
    const studentEmail = pickStudentEmail(row.emails);
    const found = row.emails.flatMap(({ email }) => {
      const account = byEmail.get(normalizeGoogleEmail(email));
      return account?.memberId === null &&
        account.disposition === "unmatched" &&
        !account.isBot &&
        !unlinked.has(`${account.id}|${row.id}`)
        ? [account]
        : [];
    });
    const existing =
      found.find(({ externalId }) => isStudentEmail(externalId)) ??
      (found.length === 1 ? found[0] : undefined);

    let linked: typeof externalAccount.$inferSelect | undefined;
    if (existing !== undefined) {
      [linked] = await executor
        .update(externalAccount)
        .set({
          memberId: row.id,
          disposition: "linked",
          linkSource: "matched",
        })
        .where(
          and(
            eq(externalAccount.id, existing.id),
            isNull(externalAccount.memberId),
          ),
        )
        .returning();
    } else if (studentEmail !== null && !byEmail.has(studentEmail)) {
      [linked] = await executor
        .insert(externalAccount)
        .values({
          provider: "google_drive",
          externalId: studentEmail,
          handle: studentEmail,
          memberId: row.id,
          disposition: "linked",
          linkSource: "matched",
        })
        .onConflictDoNothing()
        .returning();
    }
    if (linked === undefined) {
      continue;
    }
    byEmail.set(linked.externalId, linked);
    await executor.insert(accessEvent).values({
      provider: "google_drive",
      action: "link",
      externalAccountId: linked.id,
      memberId: row.id,
      subjectSnapshot: {
        memberName: row.fullName,
        account: {
          accountId: linked.id,
          externalId: linked.externalId,
          handle: linked.handle,
          displayName: linked.displayName,
        },
      },
      result: "ok",
      detail: "Adres Google przypisany automatycznie.",
    });
  }
}

/**
 * Members who should be on a drive but have no Google address: what address
 * the board can confirm for them (their student one, possibly built from
 * the student index).
 */
export async function listProposedAddresses(
  context: ProviderDiscrepancyContext,
): Promise<Discrepancy[]> {
  const members = await loadMembersWithoutAddress(db, "all");
  // These members have no address of their own, so a linked one belongs to
  // somebody else; an ignored one the board has set aside.
  const accounts = await db
    .select()
    .from(externalAccount)
    .where(eq(externalAccount.provider, "google_drive"));
  const taken = new Set(
    accounts
      .filter((row) => row.memberId !== null || row.disposition === "ignored")
      .map((row) => row.externalId),
  );
  const proposals = new Map(
    members.flatMap((row) => {
      const address =
        pickStudentEmail(row.emails) ?? studentEmailFromIndex(row.studentIndex);
      return address === null || taken.has(address)
        ? []
        : [[row.id, address] as const];
    }),
  );
  if (proposals.size === 0) {
    return [];
  }
  const facts = await loadMemberFacts(db, [...proposals.keys()]);
  const skipped = (memberId: string, key: string) =>
    context.exceptions.some(
      (exception) =>
        exception.kind === "skip" &&
        exception.memberId === memberId &&
        targetKey(exception.target) === key &&
        (exception.expiresAt === null || exception.expiresAt > context.now),
    );
  const grants = Map.groupBy(
    computeExpectedAccessForMembers(facts, context.rules).filter(
      (grant) => !skipped(grant.memberId, targetKey(grant.target)),
    ),
    (grant) => grant.memberId,
  );
  return [...grants].map(([memberId, [first]]) => ({
    key: `missing_identity|google_drive|${memberId}|-|-`,
    kind: "missing_identity",
    provider: "google_drive",
    memberId,
    account: null,
    target: first.target,
    expected: { level: first.level, reasons: first.reasons },
    actual: null,
    operations: [],
    delegatedProjectId: null,
    candidates: [],
    details: { proposedIdentity: proposals.get(memberId) },
  }));
}
