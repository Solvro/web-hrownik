import { and, eq } from "drizzle-orm";

import type { DatabaseExecutor } from "@/db";
import { externalMembership } from "@/db/schema/access";

import type { AccessProviderKey, MembershipState, TargetRef } from "./types";

export interface MembershipValues {
  state: MembershipState;
  level: string | null;
  externalRef: string | null;
  expiresAt: Date | null;
  detail: string | null;
}

/**
 * Records what an account holds on a target outside a scan (an executed
 * operation or a webhook); `null` removes it. Full scans merge with these
 * rows instead of blindly overwriting them (see `runAccessScan`).
 */
export async function setMembership(
  executor: DatabaseExecutor,
  input: {
    accountId: string;
    target: TargetRef;
    values: MembershipValues | null;
    seenVia: "operation" | "webhook";
  },
): Promise<void> {
  const { accountId, target, values } = input;
  if (values === null) {
    await executor
      .delete(externalMembership)
      .where(
        and(
          eq(externalMembership.externalAccountId, accountId),
          eq(externalMembership.targetKind, target.kind),
          eq(externalMembership.targetId, target.id),
        ),
      );
    return;
  }
  const row = {
    state: values.state,
    accessLevel: values.level,
    externalRef: values.externalRef,
    expiresAt: values.expiresAt,
    detail: values.detail,
    seenVia: input.seenVia,
    seenAt: new Date(),
  };
  await executor
    .insert(externalMembership)
    .values({
      ...row,
      externalAccountId: accountId,
      provider: target.provider,
      targetKind: target.kind,
      targetId: target.id,
    })
    .onConflictDoUpdate({
      target: [
        externalMembership.externalAccountId,
        externalMembership.targetKind,
        externalMembership.targetId,
      ],
      set: row,
    });
}

/** The account left the guild/org, and with it every role/team. */
export async function removeAllMemberships(
  executor: DatabaseExecutor,
  accountId: string,
  provider: AccessProviderKey,
): Promise<void> {
  await executor
    .delete(externalMembership)
    .where(
      and(
        eq(externalMembership.externalAccountId, accountId),
        eq(externalMembership.provider, provider),
      ),
    );
}
