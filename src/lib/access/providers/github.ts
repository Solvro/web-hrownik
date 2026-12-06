import { and, eq, ilike, inArray, isNotNull, isNull } from "drizzle-orm";

import type { Transaction } from "@/db";
import { db } from "@/db";
import { accessRule, accessTarget, externalAccount } from "@/db/schema/access";
import { githubExternalContributor } from "@/db/schema/github";
import { member } from "@/db/schema/members";
import {
  getGithubOrgName,
  isGithubConfigured,
} from "@/lib/integrations/github";
import { normalizeGithubLogin } from "@/lib/integrations/github-members";
import type { GithubUserById } from "@/lib/integrations/github-org";
import {
  getGithubUserById,
  getGithubUserByLogin,
  getInstallationHealth,
  getOrgMembershipDetails,
  getTeamMembership,
  listFailedOrgInvitations,
  listOrgInvitations,
  listOrgMembers,
  listOrgTeams,
  listOutsideCollaborators,
  listTeamImmediateMembers,
} from "@/lib/integrations/github-org";

import { recordAccessEvent } from "../audit";
import type { TargetRef } from "../types";
import { executeGithubOperation, readGithubLiveState } from "./github-execute";
import { buildGithubHealth, canManageMembers } from "./github-health";
import { listGithubIdentityDiscrepancies } from "./github-identity";
import {
  buildGithubScan,
  emailAccountId,
  isEmailAccountId,
  orgTarget,
  teamTarget,
  userAccount,
} from "./github-scan";
import type {
  AccessProvider,
  DefaultAccessRule,
  ProviderHealth,
  ScanResult,
  ScanScope,
  ScannedAccount,
  ScannedMembership,
  ScannedTarget,
} from "./types";

const KN_SOLVRO_TEAM = "KN Solvro";

function requireOrg(): string {
  const org = getGithubOrgName();
  if (org === null) {
    throw new Error("Integracja GitHub nie jest skonfigurowana.");
  }
  return org;
}

function rootTarget(): TargetRef | null {
  const org = getGithubOrgName();
  return org === null
    ? null
    : { provider: "github", kind: "github_org", id: org };
}

/** A login change observed by a scan, written to the audit log with the snapshot. */
export interface GithubLoginRename {
  externalId: string;
  from: string;
  to: string;
}

interface GithubScanExtra {
  renames: GithubLoginRename[];
}

function isScanExtra(value: unknown): value is GithubScanExtra {
  return (
    typeof value === "object" &&
    value !== null &&
    "renames" in value &&
    Array.isArray(value.renames)
  );
}

/** Logins to look up per scan, so one user is never fetched twice. */
function createLoginResolver() {
  const cache = new Map<string, GithubUserById | null>();
  return {
    cache,
    async resolve(login: string): Promise<void> {
      const key = normalizeGithubLogin(login);
      if (!cache.has(key)) {
        cache.set(key, await getGithubUserByLogin(login));
      }
    },
  };
}

/** Members whose stored login isn't tied to a GitHub account yet. */
async function loadUnlinkedMemberLogins(): Promise<string[]> {
  const rows = await db
    .select({ login: member.githubUsername })
    .from(member)
    .leftJoin(
      externalAccount,
      and(
        eq(externalAccount.memberId, member.id),
        eq(externalAccount.provider, "github"),
      ),
    )
    .where(and(isNotNull(member.githubUsername), isNull(externalAccount.id)));
  return rows.flatMap(({ login }) => {
    const trimmed = login?.trim() ?? "";
    return trimmed === "" ? [] : [trimmed];
  });
}

async function loadStoredHandles(): Promise<Map<string, string | null>> {
  const rows = await db
    .select({
      externalId: externalAccount.externalId,
      handle: externalAccount.handle,
    })
    .from(externalAccount)
    .where(eq(externalAccount.provider, "github"));
  return new Map(rows.map((row) => [row.externalId, row.handle]));
}

function findRenames(
  accounts: readonly ScannedAccount[],
  stored: ReadonlyMap<string, string | null>,
): GithubLoginRename[] {
  return accounts.flatMap((account) => {
    const previous = stored.get(account.externalId);
    return previous !== undefined &&
      previous !== null &&
      account.handle !== null &&
      normalizeGithubLogin(previous) !== normalizeGithubLogin(account.handle)
      ? [
          {
            externalId: account.externalId,
            from: previous,
            to: account.handle,
          },
        ]
      : [];
  });
}

/**
 * Team memberships of people with a pending organization invitation: GitHub
 * reports them as `pending` until the invitation is accepted, and the
 * generic lists don't show them.
 */
async function pendingTeamMemberships(
  invitees: readonly {
    externalId: string;
    login: string;
    expiresAt: Date | null;
  }[],
  teams: readonly { id: string; slug: string }[],
): Promise<ScannedMembership[]> {
  const memberships: ScannedMembership[] = [];
  for (const invitee of invitees) {
    for (const team of teams) {
      const state = await getTeamMembership(team.slug, invitee.login);
      if (state !== null) {
        memberships.push({
          accountExternalId: invitee.externalId,
          targetKind: "github_team",
          targetId: team.id,
          state: state.state === "pending" ? "invited" : "member",
          level: state.role,
          externalRef: null,
          expiresAt: state.state === "pending" ? invitee.expiresAt : null,
          detail: null,
        });
      }
    }
  }
  return memberships;
}

async function scanAll(): Promise<ScanResult> {
  const org = requireOrg();
  const [
    members,
    invitations,
    failedInvitations,
    outsideCollaborators,
    teams,
    health,
    memberLogins,
    storedHandles,
  ] = await Promise.all([
    listOrgMembers(),
    listOrgInvitations(),
    listFailedOrgInvitations(),
    listOutsideCollaborators(),
    listOrgTeams(),
    // Missing permissions only make team targets read-only; they don't fail the scan.
    getInstallationHealth().catch(() => null),
    loadUnlinkedMemberLogins(),
    loadStoredHandles(),
  ]);
  const teamMembers = await listTeamImmediateMembers(teams);

  // Everything the lists don't identify by id has to be looked up by login.
  const known = new Set<string>([
    ...members.map(({ login }) => normalizeGithubLogin(login)),
    ...outsideCollaborators.map(({ login }) => normalizeGithubLogin(login)),
    ...[...teamMembers.values()].flatMap((list) =>
      (list ?? []).map(({ login }) => normalizeGithubLogin(login)),
    ),
  ]);
  const resolver = createLoginResolver();
  const wanted = [
    ...invitations.flatMap(({ inviteeLogin }) =>
      inviteeLogin === null ? [] : [inviteeLogin],
    ),
    ...failedInvitations.flatMap(({ inviteeLogin }) =>
      inviteeLogin === null ? [] : [inviteeLogin],
    ),
    ...memberLogins,
  ];
  for (const login of wanted) {
    if (!known.has(normalizeGithubLogin(login))) {
      await resolver.resolve(login);
    }
  }

  const result = buildGithubScan({
    org,
    members,
    invitations,
    failedInvitations,
    outsideCollaborators,
    teams,
    teamMembers,
    resolvedLogins: resolver.cache,
    memberLogins,
    canManageTeams: health === null ? true : canManageMembers(health),
  });
  const handles = new Map(
    result.accounts.map(({ externalId, handle }) => [externalId, handle]),
  );
  const invitees = result.memberships.flatMap((membership) => {
    const login = handles.get(membership.accountExternalId);
    return membership.targetKind === "github_org" &&
      membership.state === "invited" &&
      login !== undefined &&
      login !== null
      ? [
          {
            externalId: membership.accountExternalId,
            login,
            expiresAt: membership.expiresAt,
          },
        ]
      : [];
  });
  const pendingTeams = await pendingTeamMemberships(
    invitees,
    await loadManagedTeams(),
  );
  const extra: GithubScanExtra = {
    renames: findRenames(result.accounts, storedHandles),
  };
  return {
    ...result,
    memberships: [...result.memberships, ...pendingTeams],
    extra,
  };
}

/** Teams whose membership matters for planning: those referenced by rules plus "KN Solvro". */
async function loadManagedTeams(): Promise<
  { id: string; slug: string; label: string }[]
> {
  const referenced = db
    .select({ id: accessRule.targetId })
    .from(accessRule)
    .where(eq(accessRule.targetKind, "github_team"));
  const rows = await db
    .select()
    .from(accessTarget)
    .where(
      and(
        eq(accessTarget.provider, "github"),
        eq(accessTarget.kind, "github_team"),
        isNull(accessTarget.deletedAt),
      ),
    );
  const referencedRows = await referenced;
  const referencedIds = new Set(referencedRows.map(({ id }) => id));
  return rows.flatMap((row) => {
    const slug: unknown = row.metadata.slug;
    return typeof slug === "string" &&
      (referencedIds.has(row.externalId) || row.label === KN_SOLVRO_TEAM)
      ? [{ id: row.externalId, slug, label: row.label }]
      : [];
  });
}

/** One account's state, after an operation or on „Odśwież". */
async function scanAccounts(
  externalIds: readonly string[],
): Promise<ScanResult> {
  const org = requireOrg();
  const accounts: ScannedAccount[] = [];
  const memberships: ScannedMembership[] = [];
  const stored = await loadStoredHandles();
  const teams = await loadManagedTeams();
  let invitations: Awaited<ReturnType<typeof listOrgInvitations>> | null = null;
  const loadInvitations = async () => {
    invitations ??= await listOrgInvitations();
    return invitations;
  };

  for (const externalId of externalIds) {
    if (isEmailAccountId(externalId)) {
      const pending = await loadInvitations();
      const invitation = pending.find(
        ({ email }) => email !== null && emailAccountId(email) === externalId,
      );
      if (invitation?.email != null) {
        accounts.push({
          externalId,
          handle: null,
          displayName: invitation.email,
          avatarUrl: null,
          isBot: false,
          isOwner: false,
          matchHints: [
            { field: "email", value: invitation.email, authoritative: false },
          ],
          metadata: { inviteEmail: invitation.email },
        });
        memberships.push(
          orgMembershipOf(externalId, org, "invited", {
            externalRef: String(invitation.id),
            expiresAt: invitation.expiresAt,
          }),
        );
      }
      continue;
    }

    const user = await getGithubUserById(Number(externalId));
    if (user === null) {
      continue;
    }
    const orgState = await getOrgMembershipDetails(user.login);
    accounts.push(
      userAccount(user, {
        isOwner: orgState?.role === "admin" && orgState.state === "active",
      }),
    );
    if (orgState === null) {
      continue;
    }
    if (orgState.state === "pending") {
      const pending = await loadInvitations();
      const invitation = pending.find(
        ({ inviteeLogin }) =>
          inviteeLogin !== null &&
          normalizeGithubLogin(inviteeLogin) ===
            normalizeGithubLogin(user.login),
      );
      const invited = orgMembershipOf(externalId, org, "invited", {
        externalRef: invitation === undefined ? null : String(invitation.id),
        expiresAt: invitation?.expiresAt ?? null,
      });
      memberships.push(
        invited,
        ...(await pendingTeamMemberships(
          [
            {
              externalId,
              login: user.login,
              expiresAt: invited.expiresAt,
            },
          ],
          teams,
        )),
      );
      continue;
    }
    memberships.push(orgMembershipOf(externalId, org, "member"));
    for (const team of teams) {
      const teamState = await getTeamMembership(team.slug, user.login);
      if (teamState?.state === "active") {
        memberships.push({
          accountExternalId: externalId,
          targetKind: "github_team",
          targetId: team.id,
          state: "member",
          level: teamState.role,
          externalRef: null,
          expiresAt: null,
          detail: null,
        });
      }
    }
  }
  const extra: GithubScanExtra = { renames: findRenames(accounts, stored) };
  return {
    accounts,
    memberships,
    targets: [],
    stats: { accounts: accounts.length },
    extra,
  };
}

function orgMembershipOf(
  accountExternalId: string,
  org: string,
  state: ScannedMembership["state"],
  values: Partial<ScannedMembership> = {},
): ScannedMembership {
  return {
    accountExternalId,
    targetKind: "github_org",
    targetId: org,
    state,
    level: null,
    externalRef: null,
    expiresAt: null,
    detail: null,
    ...values,
  };
}

/**
 * Writes what a scan learned that isn't part of the generic snapshot: login
 * changes (audit only — `member.github_username` follows when the board
 * accepts) and accounts the board already marked as external contributors.
 */
async function persistGithubScan(
  tx: Transaction,
  result: ScanResult,
): Promise<void> {
  const accounts = await tx
    .select()
    .from(externalAccount)
    .where(
      and(
        eq(externalAccount.provider, "github"),
        inArray(
          externalAccount.externalId,
          result.accounts.map(({ externalId }) => externalId),
        ),
      ),
    );
  const byExternalId = new Map(accounts.map((row) => [row.externalId, row]));

  if (isScanExtra(result.extra)) {
    for (const rename of result.extra.renames) {
      const account = byExternalId.get(rename.externalId);
      if (account === undefined) {
        continue;
      }
      await recordAccessEvent(tx, {
        provider: "github",
        action: "login_rename",
        externalAccountId: account.id,
        memberId: account.memberId,
        subjectSnapshot: {
          memberName: null,
          account: {
            accountId: account.id,
            externalId: account.externalId,
            handle: rename.to,
            displayName: account.displayName,
          },
        },
        detail: `Zmiana loginu GitHub: ${rename.from} → ${rename.to}.`,
      });
    }
  }

  const contributors = await tx.select().from(githubExternalContributor);
  const contributorLogins = new Set(
    contributors.map(({ githubLogin }) => normalizeGithubLogin(githubLogin)),
  );
  for (const account of accounts) {
    if (
      account.disposition === "unmatched" &&
      account.handle !== null &&
      contributorLogins.has(normalizeGithubLogin(account.handle))
    ) {
      await tx
        .update(externalAccount)
        .set({ disposition: "ignored", ignoreReason: "zewnętrzny kontrybutor" })
        .where(eq(externalAccount.id, account.id));
    }
  }
}

async function getHealth(): Promise<ProviderHealth> {
  if (!isGithubConfigured()) {
    return { status: "unconfigured", checks: [], warnings: [] };
  }
  try {
    return buildGithubHealth(await getInstallationHealth());
  } catch (error) {
    console.warn("[access] GitHub health check failed:", error);
    return {
      status: "error",
      checks: [
        {
          key: "installation",
          label: "Instalacja aplikacji GitHub",
          ok: false,
          detail:
            "Nie udało się odczytać instalacji aplikacji. Sprawdź, czy aplikacja jest zainstalowana w organizacji i czy klucz jest poprawny.",
        },
      ],
      warnings: [],
    };
  }
}

async function listTargets(
  kind: ScannedTarget["kind"],
): Promise<ScannedTarget[]> {
  if (kind === "github_org") {
    return [orgTarget(requireOrg())];
  }
  if (kind === "github_team") {
    const teams = await listOrgTeams();
    return teams.map((team) => teamTarget(team, true));
  }
  return [];
}

async function defaultRules(): Promise<DefaultAccessRule[]> {
  const org = getGithubOrgName();
  if (org === null) {
    return [];
  }
  const rules: DefaultAccessRule[] = [
    {
      subjectType: "member_status",
      subjectId: null,
      statuses: ["new", "active", "honorary"],
      target: { provider: "github", kind: "github_org", id: org },
      targetLabel: org,
      level: null,
    },
  ];
  const team = await db.query.accessTarget.findFirst({
    where: and(
      eq(accessTarget.provider, "github"),
      eq(accessTarget.kind, "github_team"),
      ilike(accessTarget.label, KN_SOLVRO_TEAM),
      isNull(accessTarget.deletedAt),
    ),
  });
  if (team !== undefined) {
    rules.push({
      subjectType: "member_status",
      subjectId: null,
      statuses: ["active"],
      target: { provider: "github", kind: "github_team", id: team.externalId },
      targetLabel: team.label,
      level: "member",
    });
  }
  return rules;
}

export const githubAccessProvider: AccessProvider = {
  key: "github",
  label: "GitHub",
  capabilities: {
    // An invite needs the numeric id of an account; without one there's
    // nothing to send.
    inviteWithoutAccount: false,
    // Adding a non-member to a team invites them to the org.
    addRequiresMembership: false,
    scanObservesInvites: true,
    inviteProducesLink: false,
  },
  isConfigured: isGithubConfigured,
  getRootTarget: rootTarget,
  getHealth,
  listTargets,
  scan: async (scope: ScanScope) =>
    scope.kind === "full" ? scanAll() : scanAccounts(scope.externalIds),
  execute: async (operation) => executeGithubOperation(operation),
  readLiveState: readGithubLiveState,
  defaultRules,
  persistScan: persistGithubScan,
  listDiscrepancies: listGithubIdentityDiscrepancies,
};
