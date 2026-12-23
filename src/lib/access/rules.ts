import { eq } from "drizzle-orm";

import type { DatabaseExecutor } from "@/db";
import { accessRule, accessTarget } from "@/db/schema/access";

import { recordAccessEvent } from "./audit";
import type { AccessProviderKey, AccessTargetKind } from "./types";

export type AccessRuleValues = Omit<
  typeof accessRule.$inferInsert,
  "id" | "createdAt" | "createdByMemberId"
>;

const noSubject = { memberName: null, account: null };

/** Start of the audit detail of rules about member statuses. */
export const STATUS_RULE_DETAIL_PREFIX = "statusy ";

function describeRule(rule: AccessRuleValues): string {
  const subject =
    rule.subjectType === "member_status"
      ? `${STATUS_RULE_DETAIL_PREFIX}${(rule.statuses ?? []).join(", ")}`
      : `${rule.subjectType} ${rule.subjectId ?? ""}`;
  const level =
    rule.accessLevel === null || rule.accessLevel === undefined
      ? ""
      : ` (${rule.accessLevel})`;
  return `${subject}: ${rule.targetLabel ?? rule.targetId}${level}`;
}

/** Rules may reference targets not scanned yet; delegation settings need a catalogue row. */
async function ensureTarget(
  executor: DatabaseExecutor,
  rule: AccessRuleValues,
) {
  await executor
    .insert(accessTarget)
    .values({
      provider: rule.provider,
      kind: rule.targetKind,
      externalId: rule.targetId,
      label: rule.targetLabel ?? rule.targetId,
    })
    .onConflictDoNothing();
}

export async function insertAccessRule(
  executor: DatabaseExecutor,
  rule: AccessRuleValues,
  actorMemberId: string | null,
): Promise<string> {
  const [created] = await executor
    .insert(accessRule)
    .values({ ...rule, createdByMemberId: actorMemberId })
    .returning({ id: accessRule.id });
  await ensureTarget(executor, rule);
  await recordAccessEvent(executor, {
    provider: rule.provider,
    action: "rule.create",
    targetKind: rule.targetKind,
    targetId: rule.targetId,
    subjectSnapshot: noSubject,
    detail: describeRule(rule),
    triggeredByMemberId: actorMemberId,
  });
  return created.id;
}

export async function updateAccessRuleRow(
  executor: DatabaseExecutor,
  ruleId: string,
  rule: AccessRuleValues,
  actorMemberId: string | null,
): Promise<void> {
  const updated = await executor
    .update(accessRule)
    .set(rule)
    .where(eq(accessRule.id, ruleId))
    .returning({ id: accessRule.id });
  if (updated.length === 0) {
    throw new Error("Nie znaleziono reguły.");
  }
  await ensureTarget(executor, rule);
  await recordAccessEvent(executor, {
    provider: rule.provider,
    action: "rule.update",
    targetKind: rule.targetKind,
    targetId: rule.targetId,
    subjectSnapshot: noSubject,
    detail: describeRule(rule),
    triggeredByMemberId: actorMemberId,
  });
}

export async function deleteAccessRuleRow(
  executor: DatabaseExecutor,
  ruleId: string,
  actorMemberId: string | null,
): Promise<void> {
  const [deleted] = await executor
    .delete(accessRule)
    .where(eq(accessRule.id, ruleId))
    .returning();
  if ((deleted as typeof deleted | undefined) === undefined) {
    return;
  }
  await recordAccessEvent(executor, {
    provider: deleted.provider,
    action: "rule.delete",
    targetKind: deleted.targetKind,
    targetId: deleted.targetId,
    subjectSnapshot: noSubject,
    detail: describeRule(deleted),
    triggeredByMemberId: actorMemberId,
  });
}

/** „Nie deleguj": keeps a target with the board even if all its rules point at one project. */
export async function setTargetDelegationRow(
  executor: DatabaseExecutor,
  targetId: string,
  disabled: boolean,
  actorMemberId: string | null,
): Promise<{
  provider: AccessProviderKey;
  kind: AccessTargetKind;
  externalId: string;
}> {
  const updated = await executor
    .update(accessTarget)
    .set({ delegationDisabled: disabled })
    .where(eq(accessTarget.id, targetId))
    .returning();
  if (updated.length === 0) {
    throw new Error("Nie znaleziono celu.");
  }
  const [target] = updated;
  await recordAccessEvent(executor, {
    provider: target.provider,
    action: disabled ? "delegation.disable" : "delegation.enable",
    targetKind: target.kind,
    targetId: target.externalId,
    subjectSnapshot: noSubject,
    detail: target.label,
    triggeredByMemberId: actorMemberId,
  });
  return target;
}
