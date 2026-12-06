import { and, eq } from "drizzle-orm";

import { db } from "@/db";
import { externalAccount } from "@/db/schema/access";

import type { ScannedAccount, ScannedMembership } from "./providers/types";
import { upsertAccounts } from "./scan";
import { removeAllMemberships, setMembership } from "./snapshot";
import type { AccessProviderKey, AccessTargetKind } from "./types";

/** One change reported by a platform webhook. */
export type MembershipChange =
  /** A new account or a renamed one. */
  | { kind: "account"; account: ScannedAccount }
  /** The account now holds the target (joined, invited, level changed). */
  | {
      kind: "membership";
      account: ScannedAccount;
      membership: Omit<ScannedMembership, "accountExternalId">;
    }
  /** The account lost one target. */
  | {
      kind: "removed";
      accountExternalId: string;
      targetKind: AccessTargetKind;
      targetId: string;
    }
  /** The account left the guild/org, losing everything there. */
  | { kind: "left"; accountExternalId: string };

/**
 * Applies webhook changes on top of the last snapshot (`seen_via:
 * 'webhook'`), in one transaction. Needs no provider lock: a scan running
 * meanwhile keeps rows written after it started reading. Never changes
 * anything on the platform.
 *
 * Known limitation: removals are not tombstoned, so one arriving during a
 * running scan can be undone by that scan's older read (see
 * `replaceMemberships`); the next scan corrects it.
 */
export async function applyMembershipChanges(
  provider: AccessProviderKey,
  changes: readonly MembershipChange[],
): Promise<void> {
  await db.transaction(async (tx) => {
    const now = new Date();
    const accountId = async (externalId: string) => {
      const rows = await tx
        .select({ id: externalAccount.id })
        .from(externalAccount)
        .where(
          and(
            eq(externalAccount.provider, provider),
            eq(externalAccount.externalId, externalId),
          ),
        );
      return rows.at(0)?.id ?? null;
    };

    for (const change of changes) {
      if (change.kind === "account" || change.kind === "membership") {
        const ids = await upsertAccounts(
          tx,
          provider,
          [change.account],
          now,
          "touch",
        );
        const id = ids.get(change.account.externalId);
        if (change.kind === "membership" && id !== undefined) {
          const { membership } = change;
          await setMembership(tx, {
            accountId: id,
            target: {
              provider,
              kind: membership.targetKind,
              id: membership.targetId,
            },
            values: membership,
            seenVia: "webhook",
          });
        }
        continue;
      }
      const id = await accountId(change.accountExternalId);
      if (id === null) {
        continue;
      }
      await (change.kind === "left"
        ? removeAllMemberships(tx, id, provider)
        : setMembership(tx, {
            accountId: id,
            target: { provider, kind: change.targetKind, id: change.targetId },
            values: null,
            seenVia: "webhook",
          }));
    }
  });
}
