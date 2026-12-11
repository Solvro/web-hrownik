import { and, desc, eq, isNotNull, isNull } from "drizzle-orm";

import { db } from "@/db";
import {
  accessScan,
  accessTarget,
  externalAccount,
  externalMembership,
} from "@/db/schema/access";
import { member } from "@/db/schema/members";
import { normalizeGithubLogin } from "@/lib/integrations/github-members";

import { readStoredMissingLogins } from "./github-scan";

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
      found.push("Zaproszenie do organizacji nie powiodło się");
    } else if (org === undefined && IN_ORG_STATUSES.has(row.status)) {
      found.push("Nie ma go w organizacji GitHub");
    }
    if (found.length > 0) {
      warnings[row.memberId] = found;
    }
  }
  return warnings;
}

export interface GithubLoginCheck {
  /** Members whose GitHub login doesn't exist (and who have no linked account). */
  invalidIds: string[];
  /** When the last successful full scan finished, if known. */
  checkedAt: Date | null;
}

/**
 * Which members' GitHub logins don't exist, from the result the last full
 * scan stored on the organization target (no API calls). `null` means
 * unknown: no scan has stored a result yet.
 */
export async function loadGithubLoginCheck(): Promise<GithubLoginCheck | null> {
  const targets = await db
    .select({ metadata: accessTarget.metadata })
    .from(accessTarget)
    .where(
      and(
        eq(accessTarget.provider, "github"),
        eq(accessTarget.kind, "github_org"),
        isNull(accessTarget.deletedAt),
      ),
    )
    .limit(1);
  const missing = readStoredMissingLogins(targets.at(0)?.metadata);
  if (missing === null) {
    return null;
  }

  const [members, linked, scans] = await Promise.all([
    db
      .select({ id: member.id, login: member.githubUsername })
      .from(member)
      .where(isNotNull(member.githubUsername)),
    db
      .select({ memberId: externalAccount.memberId })
      .from(externalAccount)
      .where(eq(externalAccount.provider, "github")),
    db
      .select({ finishedAt: accessScan.finishedAt })
      .from(accessScan)
      .where(
        and(
          eq(accessScan.provider, "github"),
          eq(accessScan.kind, "full"),
          eq(accessScan.status, "succeeded"),
          isNotNull(accessScan.finishedAt),
        ),
      )
      .orderBy(desc(accessScan.finishedAt))
      .limit(1),
  ]);
  const linkedMembers = new Set(linked.map((row) => row.memberId));
  const invalidIds = members
    .filter((row) => {
      const key = normalizeGithubLogin(row.login ?? "");
      return key !== "" && !linkedMembers.has(row.id) && missing.has(key);
    })
    .map((row) => row.id);
  return { invalidIds, checkedAt: scans.at(0)?.finishedAt ?? null };
}
