import { and, eq } from "drizzle-orm";

import type { Transaction } from "@/db";
import { externalAccount } from "@/db/schema/access";
import { linkAccountToMember } from "@/lib/access/accounts";
import { linkGithubAccountToMember } from "@/lib/access/github-self-link";
import type {
  BulkAccountLinkFormValues,
  BulkAccountLinkProvider,
} from "@/lib/schemas/access";
import { githubLoginSchema } from "@/lib/schemas/github";

/** Database only: the caller wraps the whole batch in the access preview/commit. */
export async function linkAccounts(
  tx: Transaction,
  provider: BulkAccountLinkProvider,
  links: BulkAccountLinkFormValues["links"],
  actorMemberId: string,
) {
  for (const { accountId, memberId } of links) {
    const account = await tx.query.externalAccount.findFirst({
      where: eq(externalAccount.id, accountId),
    });
    if (
      account?.provider !== provider ||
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
        eq(externalAccount.provider, provider),
        eq(externalAccount.memberId, memberId),
      ),
    });
    if (existing !== undefined) {
      throw new Error(
        `Wybrany członek ma już powiązane konto ${provider === "discord" ? "Discord" : "GitHub"}. Odśwież stronę i popraw wybór.`,
      );
    }
    if (
      provider === "github" &&
      !githubLoginSchema.safeParse(account.handle).success
    ) {
      throw new Error(
        "To konto nie ma loginu GitHub. Odśwież listę kont po przyjęciu zaproszenia.",
      );
    }
    await (provider === "github"
      ? linkGithubAccountToMember(tx, {
          memberId,
          account: {
            externalId: account.externalId,
            handle: githubLoginSchema.parse(account.handle),
            displayName: account.displayName,
          },
          actorMemberId,
          linkSource: "manual",
        })
      : linkAccountToMember(tx, { accountId }, memberId, actorMemberId));
  }
}
