import { and, eq } from "drizzle-orm";

import type { Transaction } from "@/db";
import { externalAccount } from "@/db/schema/access";
import { linkAccountToMember } from "@/lib/access/accounts";
import type { BulkDiscordLinkFormValues } from "@/lib/schemas/access";

/** Database only: the caller wraps the whole batch in the access preview/commit. */
export async function linkDiscordAccounts(
  tx: Transaction,
  links: BulkDiscordLinkFormValues["links"],
  actorMemberId: string,
) {
  for (const { accountId, memberId } of links) {
    const account = await tx.query.externalAccount.findFirst({
      where: eq(externalAccount.id, accountId),
    });
    if (
      account?.provider !== "discord" ||
      account.isBot ||
      account.disposition !== "unmatched" ||
      account.memberId !== null
    ) {
      throw new Error(
        "Lista kont się zmieniła. Odśwież stronę i sprawdź powiązania ponownie.",
      );
    }
    const existing = await tx.query.externalAccount.findFirst({
      where: and(
        eq(externalAccount.provider, "discord"),
        eq(externalAccount.memberId, memberId),
      ),
    });
    if (existing !== undefined) {
      throw new Error(
        "Wybrany członek ma już powiązane konto Discord. Odśwież stronę i popraw wybór.",
      );
    }
    await linkAccountToMember(tx, { accountId }, memberId, actorMemberId);
  }
}
