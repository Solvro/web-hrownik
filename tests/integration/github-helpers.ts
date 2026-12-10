import { eq } from "drizzle-orm";

import { db } from "@/db";
import { externalAccount } from "@/db/schema/access";
import { githubAccessProvider } from "@/lib/access/providers/github";
import { runAccessScan } from "@/lib/access/scan";

import { membershipsOf } from "./access-helpers";

export async function scanGithub() {
  return runAccessScan(githubAccessProvider);
}

export async function accountOf(externalId: string) {
  const account = await db.query.externalAccount.findFirst({
    where: eq(externalAccount.externalId, externalId),
  });
  if (account === undefined) {
    throw new Error(`No account ${externalId}`);
  }
  return account;
}

/** The snapshot of one account as `kind:id:state` strings. */
export async function holdingsOf(externalId: string) {
  const account = await accountOf(externalId);
  return membershipsOf(account.id);
}

export function sorted(values: readonly string[]): string[] {
  return values.toSorted((a, b) => a.localeCompare(b));
}
