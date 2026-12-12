import type { SQL } from "drizzle-orm";
import {
  and,
  desc,
  eq,
  gt,
  gte,
  inArray,
  isNotNull,
  isNull,
  lt,
  ne,
  not,
  notInArray,
  or,
  sql,
} from "drizzle-orm";

import type { DatabaseExecutor, Transaction } from "@/db";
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
import type {
  AccessProvider,
  ScanResult,
  ScanScope,
  ScannedAccount,
} from "./providers/types";
import { deduplicateScanMemberships } from "./scan-memberships";
import type { AccessProviderKey } from "./types";

export interface ScanOutcome {
  scanId: string;
  status: "succeeded" | "failed" | "skipped";
  error: string | null;
  stats: Record<string, number>;
}

const BUSY_MESSAGE =
  "Trwa inny skan albo wykonywanie operacji. Spróbuj ponownie za chwilę.";

const NOTHING_TO_SCAN_MESSAGE = "Brak kont do odświeżenia.";
/** Marker returned from the locked section: there was nothing to read. */
const NOTHING_TO_SCAN = Symbol("nothing-to-scan");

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
  const kinds = [
    ...new Set(
      result.scannedTargetKinds ?? result.targets.map(({ kind }) => kind),
    ),
  ];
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
          seen.length > 0
            ? notInArray(accessTarget.externalId, seen)
            : undefined,
          isNull(accessTarget.deletedAt),
        ),
      );
  }
}

/** Inserts or refreshes inventory accounts; returns external id → row id. */
export async function upsertAccounts(
  executor: DatabaseExecutor,
  provider: AccessProviderKey,
  accounts: readonly ScannedAccount[],
  now: Date,
  /**
   * `"touch"` (webhooks, which carry partial data) only refreshes handle,
   * display name, avatar and last-seen of existing accounts; full values
   * are written on insert only.
   */
  onExisting: "replace" | "touch" = "replace",
): Promise<Map<string, string>> {
  if (accounts.length === 0) {
    return new Map();
  }
  // A collaborator may appear in several repository responses. Keep the
  // first account, preserving richer org/team data over repo-only data.
  const uniqueAccounts = new Map<string, ScannedAccount>();
  for (const account of accounts) {
    if (!uniqueAccounts.has(account.externalId)) {
      uniqueAccounts.set(account.externalId, account);
    }
  }
  const rows = await executor
    .insert(externalAccount)
    .values(
      [...uniqueAccounts.values()].map((account) => ({
        provider,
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
      set:
        onExisting === "touch"
          ? {
              handle: sql`excluded.handle`,
              displayName: sql`excluded.display_name`,
              avatarUrl: sql`excluded.avatar_url`,
              lastSeenAt: now,
            }
          : {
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

/**
 * Rows the scan must not overwrite: written by operations or webhooks after
 * the scan started reading, and — on platforms whose scans can't see
 * invitations — unexpired invitations recorded by operations.
 */
/**
 * An invitation recorded by an operation on a platform whose scans can't
 * see invitations, and that never expires, is forgotten after this long.
 */
const UNOBSERVED_INVITE_MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000;

function keptBeyondScan(
  provider: AccessProvider,
  scanStartedAt: Date,
  now: Date,
): SQL {
  const newer = gte(externalMembership.seenAt, scanStartedAt);
  const invisibleInvite = and(
    eq(externalMembership.state, "invited"),
    or(
      and(
        isNull(externalMembership.expiresAt),
        gt(
          externalMembership.seenAt,
          new Date(now.getTime() - UNOBSERVED_INVITE_MAX_AGE_MS),
        ),
      ),
      and(
        isNotNull(externalMembership.expiresAt),
        gt(externalMembership.expiresAt, now),
      ),
    ),
  );
  const kept = provider.capabilities.scanObservesInvites
    ? newer
    : sql`(${newer} OR ${invisibleInvite})`;
  return sql`(${ne(externalMembership.seenVia, "scan")} AND ${kept})`;
}

/**
 * Replaces the scanned part of the snapshot. Kept rows (see
 * {@link keptBeyondScan}) survive until the scan reports the account as a
 * member of that target, or they expire.
 */
async function replaceMemberships(
  tx: Transaction,
  provider: AccessProvider,
  result: ScanResult,
  scope: ScanScope,
  accountIds: ReadonlyMap<string, string>,
  scanStartedAt: Date,
  now: Date,
) {
  const kept = keptBeyondScan(provider, scanStartedAt, now);
  // Known limitation: a webhook removal ("removed"/"left") that lands while
  // this scan is running is not protected (only additions are kept, via
  // `kept`), so the scan's older read can bring the membership back. The
  // next scan corrects it.
  if (scope.kind === "full") {
    await tx
      .delete(externalMembership)
      .where(and(eq(externalMembership.provider, provider.key), not(kept)));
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
        and(
          inArray(
            externalMembership.externalAccountId,
            scoped.map(({ id }) => id),
          ),
          not(kept),
        ),
      );
    }
  }

  const rows = deduplicateScanMemberships(result.memberships).flatMap(
    (membership) => {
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
    },
  );
  if (rows.length > 0) {
    await tx
      .insert(externalMembership)
      .values(rows)
      .onConflictDoUpdate({
        target: [
          externalMembership.externalAccountId,
          externalMembership.targetKind,
          externalMembership.targetId,
        ],
        set: {
          state: sql`excluded.state`,
          accessLevel: sql`excluded.access_level`,
          externalRef: sql`excluded.external_ref`,
          expiresAt: sql`excluded.expires_at`,
          detail: sql`excluded.detail`,
          seenVia: sql`excluded.seen_via`,
          seenAt: sql`excluded.seen_at`,
        },
        // A kept row wins unless the scan sees the account as a member.
        setWhere: sql`excluded.state = 'member' OR ${lt(externalMembership.seenAt, scanStartedAt)}`,
      });
  }
  return rows.length;
}

/** Scans still `running` after this long were interrupted (crash, timeout). */
const STALE_SCAN_MS = 30 * 60_000;

async function failInterruptedScans(provider: AccessProvider) {
  await db
    .update(accessScan)
    .set({
      status: "failed",
      finishedAt: new Date(),
      error: "Skan został przerwany.",
    })
    .where(
      and(
        eq(accessScan.provider, provider.key),
        eq(accessScan.status, "running"),
        lt(accessScan.startedAt, new Date(Date.now() - STALE_SCAN_MS)),
      ),
    );
}

export type ScanTarget =
  | { memberId?: undefined; accountExternalIds?: undefined }
  | { memberId: string; accountExternalIds?: undefined }
  | { memberId?: undefined; accountExternalIds: string[] };

/**
 * Refreshes the stored state of one platform. The provider reads
 * everything first, outside any transaction; only a complete result
 * replaces the previous snapshot, in one short transaction, so a failed
 * scan leaves the last good one in place (and records the error on the
 * `access_scan` row). Never changes anything on the platform.
 */
export async function runAccessScan(
  provider: AccessProvider,
  options: ScanTarget & { triggeredByMemberId?: string | null } = {},
): Promise<ScanOutcome> {
  await failInterruptedScans(provider);
  const isFull =
    options.memberId === undefined && options.accountExternalIds === undefined;
  const [scanRow] = await db
    .insert(accessScan)
    .values({
      provider: provider.key,
      kind: isFull ? "full" : "member",
      memberId: options.memberId ?? null,
      triggeredByMemberId: options.triggeredByMemberId ?? null,
    })
    .returning({ id: accessScan.id, startedAt: accessScan.startedAt });

  const finish = async (outcome: Omit<ScanOutcome, "scanId">) => {
    await db
      .update(accessScan)
      .set({
        status: outcome.status,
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
    const locked = await withProviderLock(provider.key, 0, async () => {
      const scope = await resolveScope(provider, options);
      if (scope.kind === "accounts" && scope.externalIds.length === 0) {
        return NOTHING_TO_SCAN;
      }
      const scanStartedAt = new Date();
      const result = await provider.scan(scope);
      return db.transaction(async (tx) => {
        const now = new Date();
        await upsertTargets(tx, provider, result, scope, now);
        const accountIds = await upsertAccounts(
          tx,
          provider.key,
          result.accounts,
          now,
        );
        const linked = await linkAuthoritativeMatches(tx, provider, [
          ...accountIds.values(),
        ]);
        const memberships = await replaceMemberships(
          tx,
          provider,
          result,
          scope,
          accountIds,
          scanStartedAt,
          now,
        );
        await provider.persistScan?.(tx, result);
        return {
          ...result.stats,
          accounts: accountIds.size,
          memberships,
          targets: result.targets.length,
          linked,
        };
      });
    });
    if (!locked.acquired) {
      return await finish({
        status: "skipped",
        error: BUSY_MESSAGE,
        stats: {},
      });
    }
    if (locked.value === NOTHING_TO_SCAN) {
      return await finish({
        status: "skipped",
        error: NOTHING_TO_SCAN_MESSAGE,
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

/** The last scan that published a snapshot, e.g. for „stan z 12 min temu". */
export async function getLastSuccessfulScan(
  provider: AccessProviderKey,
  kind: "full" | "member" = "full",
) {
  const rows = await db
    .select()
    .from(accessScan)
    .where(
      and(
        eq(accessScan.provider, provider),
        eq(accessScan.kind, kind),
        eq(accessScan.status, "succeeded"),
      ),
    )
    .orderBy(desc(accessScan.finishedAt))
    .limit(1);
  return rows.at(0) ?? null;
}

async function resolveScope(
  provider: AccessProvider,
  target: ScanTarget,
): Promise<ScanScope> {
  if (target.accountExternalIds !== undefined) {
    return { kind: "accounts", externalIds: target.accountExternalIds };
  }
  if (target.memberId === undefined) {
    return { kind: "full" };
  }
  const accounts = await db
    .select({ externalId: externalAccount.externalId })
    .from(externalAccount)
    .where(
      and(
        eq(externalAccount.provider, provider.key),
        eq(externalAccount.memberId, target.memberId),
      ),
    );
  return {
    kind: "accounts",
    externalIds: accounts.map(({ externalId }) => externalId),
  };
}
