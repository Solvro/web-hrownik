import { and, eq, inArray, isNull, notInArray, sql } from "drizzle-orm";

import type { Transaction } from "@/db";
import { db } from "@/db";
import {
  accessEvent,
  accessScan,
  accessTarget,
  externalAccount,
  externalMembership,
} from "@/db/schema/access";

import { withProviderLock } from "./locks";
import { findAuthoritativeMatch, loadMatchableMembers } from "./match";
import type { AccessProvider, ScanResult, ScanScope } from "./providers/types";

export interface ScanOutcome {
  scanId: string;
  status: "succeeded" | "failed" | "skipped";
  error: string | null;
  stats: Record<string, number>;
}

const BUSY_MESSAGE =
  "Trwa inny skan albo wykonywanie operacji. Spróbuj ponownie za chwilę.";

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function upsertTargets(
  tx: Transaction,
  provider: AccessProvider,
  result: ScanResult,
  scope: ScanScope,
  now: Date,
) {
  for (const target of result.targets) {
    await tx
      .insert(accessTarget)
      .values({
        provider: provider.key,
        kind: target.kind,
        externalId: target.externalId,
        label: target.label,
        parentExternalId: target.parentExternalId,
        metadata: target.metadata,
        manageable: target.manageable,
        seenAt: now,
      })
      .onConflictDoUpdate({
        target: [
          accessTarget.provider,
          accessTarget.kind,
          accessTarget.externalId,
        ],
        set: {
          label: target.label,
          parentExternalId: target.parentExternalId,
          metadata: target.metadata,
          manageable: target.manageable,
          seenAt: now,
          deletedAt: null,
        },
      });
  }
  if (scope.kind !== "full") {
    return;
  }
  // Targets of the scanned kinds that weren't seen are gone from the platform.
  const kinds = [...new Set(result.targets.map(({ kind }) => kind))];
  for (const kind of kinds) {
    const seen = result.targets
      .filter((target) => target.kind === kind)
      .map(({ externalId }) => externalId);
    await tx
      .update(accessTarget)
      .set({ deletedAt: now })
      .where(
        and(
          eq(accessTarget.provider, provider.key),
          eq(accessTarget.kind, kind),
          notInArray(accessTarget.externalId, seen),
          isNull(accessTarget.deletedAt),
        ),
      );
  }
}

async function upsertAccounts(
  tx: Transaction,
  provider: AccessProvider,
  result: ScanResult,
  now: Date,
): Promise<Map<string, string>> {
  if (result.accounts.length === 0) {
    return new Map();
  }
  const rows = await tx
    .insert(externalAccount)
    .values(
      result.accounts.map((account) => ({
        provider: provider.key,
        externalId: account.externalId,
        handle: account.handle,
        displayName: account.displayName,
        avatarUrl: account.avatarUrl,
        isBot: account.isBot,
        isOwner: account.isOwner,
        matchHints: account.matchHints,
        metadata: account.metadata,
        firstSeenAt: now,
        lastSeenAt: now,
      })),
    )
    .onConflictDoUpdate({
      target: [externalAccount.provider, externalAccount.externalId],
      set: {
        handle: sql`excluded.handle`,
        displayName: sql`excluded.display_name`,
        avatarUrl: sql`excluded.avatar_url`,
        isBot: sql`excluded.is_bot`,
        isOwner: sql`excluded.is_owner`,
        matchHints: sql`excluded.match_hints`,
        metadata: sql`excluded.metadata`,
        lastSeenAt: now,
      },
    })
    .returning({
      id: externalAccount.id,
      externalId: externalAccount.externalId,
    });
  return new Map(rows.map((row) => [row.externalId, row.id]));
}

/**
 * Links unmatched accounts whose authoritative hint points at exactly one
 * member without an account on this platform (e.g. a GitHub id resolved
 * from that member's login). Everything else stays a proposal.
 */
async function linkAuthoritativeMatches(
  tx: Transaction,
  provider: AccessProvider,
  accountIds: readonly string[],
): Promise<number> {
  if (accountIds.length === 0) {
    return 0;
  }
  const candidates = await tx.query.externalAccount.findMany({
    where: and(
      inArray(externalAccount.id, [...accountIds]),
      isNull(externalAccount.memberId),
      eq(externalAccount.disposition, "unmatched"),
    ),
  });
  const withHints = candidates.filter((account) =>
    account.matchHints.some(({ authoritative }) => authoritative),
  );
  if (withHints.length === 0) {
    return 0;
  }

  const members = await loadMatchableMembers(tx);
  const linkedRows = await tx
    .select({ memberId: externalAccount.memberId })
    .from(externalAccount)
    .where(eq(externalAccount.provider, provider.key));
  const linkedMembers = new Set(linkedRows.map(({ memberId }) => memberId));

  const proposals = new Map<string, string[]>();
  for (const account of withHints) {
    const memberId = findAuthoritativeMatch(account.matchHints, members);
    if (memberId !== null && !linkedMembers.has(memberId)) {
      proposals.set(memberId, [...(proposals.get(memberId) ?? []), account.id]);
    }
  }

  let linked = 0;
  for (const [memberId, ids] of proposals) {
    // Two accounts claiming one member is a collision for the board.
    if (ids.length !== 1) {
      continue;
    }
    const [account] = await tx
      .update(externalAccount)
      .set({ memberId, disposition: "linked", linkSource: "matched" })
      .where(eq(externalAccount.id, ids[0]))
      .returning();
    await tx.insert(accessEvent).values({
      provider: provider.key,
      action: "link",
      externalAccountId: account.id,
      memberId,
      subjectSnapshot: {
        memberName:
          members.find((candidate) => candidate.id === memberId)?.fullName ??
          null,
        account: {
          accountId: account.id,
          externalId: account.externalId,
          handle: account.handle,
          displayName: account.displayName,
        },
      },
      result: "ok",
      detail: "Konto dopasowane automatycznie podczas skanu.",
    });
    linked += 1;
  }
  return linked;
}

async function replaceMemberships(
  tx: Transaction,
  provider: AccessProvider,
  result: ScanResult,
  scope: ScanScope,
  accountIds: ReadonlyMap<string, string>,
  now: Date,
) {
  if (scope.kind === "full") {
    await tx
      .delete(externalMembership)
      .where(eq(externalMembership.provider, provider.key));
  } else if (scope.externalIds.length > 0) {
    const scoped = await tx
      .select({ id: externalAccount.id })
      .from(externalAccount)
      .where(
        and(
          eq(externalAccount.provider, provider.key),
          inArray(externalAccount.externalId, scope.externalIds),
        ),
      );
    if (scoped.length > 0) {
      await tx.delete(externalMembership).where(
        inArray(
          externalMembership.externalAccountId,
          scoped.map(({ id }) => id),
        ),
      );
    }
  }

  const rows = result.memberships.flatMap((membership) => {
    const accountId = accountIds.get(membership.accountExternalId);
    return accountId === undefined
      ? []
      : [
          {
            externalAccountId: accountId,
            provider: provider.key,
            targetKind: membership.targetKind,
            targetId: membership.targetId,
            state: membership.state,
            accessLevel: membership.level,
            externalRef: membership.externalRef,
            expiresAt: membership.expiresAt,
            detail: membership.detail,
            seenVia: "scan" as const,
            seenAt: now,
          },
        ];
  });
  if (rows.length > 0) {
    await tx.insert(externalMembership).values(rows).onConflictDoNothing();
  }
  return rows.length;
}

/**
 * Refreshes the stored state of one platform. The provider reads
 * everything first; only a complete result replaces the previous snapshot,
 * in one transaction, so a failed scan leaves the last good one in place
 * (and records the error on the `access_scan` row). Never changes anything
 * on the platform.
 */
export async function runAccessScan(
  provider: AccessProvider,
  options: { memberId?: string; triggeredByMemberId?: string | null } = {},
): Promise<ScanOutcome> {
  const [scanRow] = await db
    .insert(accessScan)
    .values({
      provider: provider.key,
      kind: options.memberId === undefined ? "full" : "member",
      memberId: options.memberId ?? null,
      triggeredByMemberId: options.triggeredByMemberId ?? null,
    })
    .returning({ id: accessScan.id });

  const finish = async (outcome: Omit<ScanOutcome, "scanId">) => {
    await db
      .update(accessScan)
      .set({
        status: outcome.status === "succeeded" ? "succeeded" : "failed",
        finishedAt: new Date(),
        error: outcome.error,
        stats: outcome.stats,
      })
      .where(eq(accessScan.id, scanRow.id));
    return { scanId: scanRow.id, ...outcome };
  };

  if (!provider.isConfigured()) {
    return finish({
      status: "failed",
      error: `Integracja ${provider.label} nie jest skonfigurowana.`,
      stats: {},
    });
  }

  try {
    const locked = await withProviderLock(
      provider.key,
      { kind: "try" },
      async (tx) => {
        const scope = await resolveScope(tx, provider, options.memberId);
        if (scope.kind === "accounts" && scope.externalIds.length === 0) {
          return { accounts: 0, memberships: 0, targets: 0, linked: 0 };
        }
        const result = await provider.scan(scope);
        const now = new Date();
        await upsertTargets(tx, provider, result, scope, now);
        const accountIds = await upsertAccounts(tx, provider, result, now);
        const linked = await linkAuthoritativeMatches(tx, provider, [
          ...accountIds.values(),
        ]);
        const memberships = await replaceMemberships(
          tx,
          provider,
          result,
          scope,
          accountIds,
          now,
        );
        return {
          ...result.stats,
          accounts: accountIds.size,
          memberships,
          targets: result.targets.length,
          linked,
        };
      },
    );
    if (!locked.acquired) {
      return await finish({
        status: "skipped",
        error: BUSY_MESSAGE,
        stats: {},
      });
    }
    return await finish({
      status: "succeeded",
      error: null,
      stats: locked.value,
    });
  } catch (error) {
    console.warn(`[access] ${provider.key} scan failed:`, error);
    return finish({ status: "failed", error: errorMessage(error), stats: {} });
  }
}

async function resolveScope(
  tx: Transaction,
  provider: AccessProvider,
  memberId: string | undefined,
): Promise<ScanScope> {
  if (memberId === undefined) {
    return { kind: "full" };
  }
  const accounts = await tx
    .select({ externalId: externalAccount.externalId })
    .from(externalAccount)
    .where(
      and(
        eq(externalAccount.provider, provider.key),
        eq(externalAccount.memberId, memberId),
      ),
    );
  return {
    kind: "accounts",
    externalIds: accounts.map(({ externalId }) => externalId),
  };
}
