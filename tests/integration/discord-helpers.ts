import { db } from "@/db";
import { member } from "@/db/schema/members";
import { linkAccountToMember } from "@/lib/access/accounts";
import { discordProvider } from "@/lib/access/providers/discord";
import { runAccessScan } from "@/lib/access/scan";
import type { MemberStatus } from "@/lib/schemas/members";

import { addMember, snowflake } from "../fixtures/fake-discord-guild";

export async function scanDiscord() {
  return runAccessScan(discordProvider);
}

export async function createMemberWithHint(
  fullName: string,
  discordHandleHint: string | null,
  status: MemberStatus = "active",
): Promise<string> {
  const [created] = await db
    .insert(member)
    .values({ fullName, status, discordHandleHint })
    .returning();
  return created.id;
}

/**
 * Puts the member on the fake server (holding `roleIds`), scans it and
 * links the resulting account the way the board would.
 */
export async function joinAndLink(
  memberId: string,
  userNumber: number,
  username: string,
  roleIds: string[] = [],
): Promise<string> {
  addMember(snowflake(userNumber), username, { roleIds });
  await scanDiscord();
  const account = await db.query.externalAccount.findFirst({
    where: (table, { and, eq }) =>
      and(
        eq(table.provider, "discord"),
        eq(table.externalId, snowflake(userNumber)),
      ),
  });
  if (account === undefined) {
    throw new Error("The scan did not see the account.");
  }
  await linkAccountToMember(db, { accountId: account.id }, memberId, null);
  return account.id;
}
