import { db } from "@/db";
import {
  accessEvent,
  accessException,
  accessOperationBatch,
  accessRule,
  accessScan,
  accessTarget,
  externalAccount,
  externalMembership,
} from "@/db/schema/access";
import { member } from "@/db/schema/members";
import { roleAssignment } from "@/db/schema/roles";
import type { AccessRuleInput, TargetRef } from "@/lib/access/types";
import { getSectionMemberRole } from "@/lib/members/create-member";
import type { MemberStatus } from "@/lib/schemas/members";

import type { FakeProvider } from "../fixtures/fake-access-provider";
import {
  scannedAccount,
  scannedMembership,
} from "../fixtures/fake-access-provider";

export async function resetAccessTables() {
  await db.delete(accessOperationBatch);
  await db.delete(accessEvent);
  await db.delete(accessScan);
  await db.delete(accessException);
  await db.delete(accessRule);
  await db.delete(accessTarget);
  await db.delete(externalAccount);
}

export async function createTestMember(
  fullName: string,
  status: MemberStatus,
  sectionIds: string[] = [],
): Promise<string> {
  const [created] = await db
    .insert(member)
    .values({ fullName, status })
    .returning();
  if (sectionIds.length > 0) {
    const sectionRole = await getSectionMemberRole(db);
    await db.insert(roleAssignment).values(
      sectionIds.map((sectionId) => ({
        memberId: created.id,
        roleDefinitionId: sectionRole.id,
        sectionId,
      })),
    );
  }
  return created.id;
}

export async function insertRule(
  target: TargetRef,
  subject: Pick<AccessRuleInput, "subjectType"> &
    Partial<Pick<AccessRuleInput, "subjectId" | "statuses" | "level">>,
) {
  const [created] = await db
    .insert(accessRule)
    .values({
      provider: target.provider,
      subjectType: subject.subjectType,
      subjectId: subject.subjectId ?? null,
      statuses: subject.statuses ?? null,
      targetKind: target.kind,
      targetId: target.id,
      accessLevel: subject.level ?? null,
    })
    .returning();
  await db
    .insert(accessTarget)
    .values({
      provider: target.provider,
      kind: target.kind,
      externalId: target.id,
      label: target.id,
      // As if a scan had seen it, so it can be granted and delegated.
      seenAt: new Date(),
    })
    .onConflictDoNothing();
  return created.id;
}

/**
 * Puts an account on the fake platform and in the stored snapshot (as if
 * scanned), linked to the member.
 */
export async function linkAccount(
  provider: FakeProvider,
  memberId: string | null,
  externalId: string,
  holds: TargetRef[],
): Promise<string> {
  provider.platform.accounts.push(scannedAccount(externalId));
  provider.platform.memberships.push(
    ...holds.map((target) => scannedMembership(externalId, target)),
  );
  const [created] = await db
    .insert(externalAccount)
    .values({
      provider: provider.key,
      externalId,
      handle: `user-${externalId}`,
      memberId,
      disposition: memberId === null ? "unmatched" : "linked",
      linkSource: memberId === null ? null : "manual",
    })
    .returning();
  if (holds.length > 0) {
    await db.insert(externalMembership).values(
      holds.map((target) => ({
        externalAccountId: created.id,
        provider: provider.key,
        targetKind: target.kind,
        targetId: target.id,
        state: "member" as const,
        seenVia: "scan" as const,
      })),
    );
  }
  return created.id;
}

export async function membershipsOf(accountId: string) {
  const rows = await db.query.externalMembership.findMany({
    where: (table, { eq }) => eq(table.externalAccountId, accountId),
  });
  return rows
    .map((row) => `${row.targetKind}:${row.targetId}:${row.state}`)
    .toSorted();
}
