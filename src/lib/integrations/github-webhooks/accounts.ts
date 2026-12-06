import { and, eq } from "drizzle-orm";

import { db } from "@/db";
import { externalAccount } from "@/db/schema/access";
import { userAccount } from "@/lib/access/providers/github-scan";
import type { ScannedAccount } from "@/lib/access/providers/types";
import { getGithubOrgName } from "@/lib/integrations/github";

interface WebhookUser {
  id: number;
  login: string;
  avatar_url: string;
  type: string;
}

/** Events for other organizations the app happens to be installed on are not ours. */
export function isOwnOrganization(login: string | undefined): boolean {
  const own = getGithubOrgName();
  if (own === null || login === undefined) {
    return false;
  }
  return own.toLowerCase() === login.toLowerCase();
}

/**
 * Most payloads don't say whether a user owns the org, so the flag a scan
 * recorded is carried over: a webhook must never turn an owner into a
 * removable member.
 */
export async function webhookAccount(
  user: WebhookUser,
  overrides: Partial<ScannedAccount> = {},
): Promise<ScannedAccount> {
  const existing = await db.query.externalAccount.findFirst({
    where: and(
      eq(externalAccount.provider, "github"),
      eq(externalAccount.externalId, String(user.id)),
    ),
  });
  return userAccount(
    { id: user.id, login: user.login, avatarUrl: user.avatar_url },
    {
      isBot: user.type === "Bot",
      isOwner: existing?.isOwner ?? false,
      metadata: existing?.metadata ?? {},
      ...overrides,
    },
  );
}
