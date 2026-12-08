import { eq } from "drizzle-orm";

import { db } from "@/db";
import { externalAccount, externalMembership } from "@/db/schema/access";
import { member } from "@/db/schema/members";
import { normalizeGithubLogin } from "@/lib/integrations/github-members";

/** Members who are expected in the organization (see the default rules). */
const IN_ORG_STATUSES = new Set(["new", "active", "honorary"]);

/**
 * Warnings about members' GitHub state, from the stored snapshot only (no
 * API calls): login differs from the linked account, not in the organization,
 * pending or failed invitation. Keyed by member id.
 */
export async function loadGithubMemberWarnings(): Promise<
  Record<string, string[]>
> {
  const [rows, orgRows] = await Promise.all([
    db
      .select({
        memberId: member.id,
        status: member.status,
        login: member.githubUsername,
        accountId: externalAccount.id,
        handle: externalAccount.handle,
      })
      .from(externalAccount)
      .innerJoin(member, eq(member.id, externalAccount.memberId))
      .where(eq(externalAccount.provider, "github")),
    db
      .select()
      .from(externalMembership)
      .where(eq(externalMembership.targetKind, "github_org")),
  ]);
  // Without a scan every linked member would look absent.
  if (orgRows.length === 0) {
    return {};
  }
  const orgByAccount = new Map(
    orgRows.map((row) => [row.externalAccountId, row]),
  );

  const warnings: Record<string, string[]> = {};
  for (const row of rows) {
    const found: string[] = [];
    if (
      row.handle !== null &&
      normalizeGithubLogin(row.handle) !== normalizeGithubLogin(row.login ?? "")
    ) {
      found.push(
        `Login w profilu różni się od powiązanego konta GitHub (@${row.handle})`,
      );
    }
    const org = orgByAccount.get(row.accountId);
    if (org?.state === "invited") {
      found.push("Zaproszenie do organizacji czeka na akceptację");
    } else if (org?.state === "invite_failed") {
      found.push(
        `Zaproszenie do organizacji nie powiodło się${org.detail === null ? "" : `: ${org.detail}`}`,
      );
    } else if (org === undefined && IN_ORG_STATUSES.has(row.status)) {
      found.push("Nie ma go w organizacji GitHub");
    }
    if (found.length > 0) {
      warnings[row.memberId] = found;
    }
  }
  return warnings;
}
