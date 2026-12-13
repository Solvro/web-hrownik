import { and, eq, inArray, isNotNull } from "drizzle-orm";

import type { DatabaseExecutor } from "@/db";
import { externalAccount } from "@/db/schema/access";
import { member } from "@/db/schema/members";
import { reattributeActivityForMember } from "@/lib/integrations/github-activity";

/**
 * A profile login is a hint until linking. Afterwards it mirrors the account
 * identified by GitHub id, even if another member has entered the same hint.
 * Call inside the transaction that refreshes or links the account.
 */
export async function syncLinkedGithubProfiles(
  executor: DatabaseExecutor,
  accountIds: readonly string[],
  reattributeUnchanged = false,
): Promise<void> {
  if (accountIds.length === 0) {
    return;
  }
  const accounts = await executor
    .select({
      memberId: member.id,
      login: member.githubUsername,
      handle: externalAccount.handle,
    })
    .from(externalAccount)
    .innerJoin(member, eq(member.id, externalAccount.memberId))
    .where(
      and(
        eq(externalAccount.provider, "github"),
        inArray(externalAccount.id, [...accountIds]),
        isNotNull(externalAccount.handle),
      ),
    );
  for (const account of accounts) {
    if (account.handle === null) {
      continue;
    }
    if (account.login !== account.handle) {
      await executor
        .update(member)
        .set({ githubUsername: account.handle })
        .where(eq(member.id, account.memberId));
    }
    if (account.login !== account.handle || reattributeUnchanged) {
      await reattributeActivityForMember(
        account.memberId,
        account.handle,
        executor,
      );
    }
  }
}
