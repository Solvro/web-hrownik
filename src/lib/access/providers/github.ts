import { RequestError } from "@octokit/request-error";
import {
  and,
  eq,
  ilike,
  inArray,
  isNotNull,
  isNull,
  notInArray,
  sql,
} from "drizzle-orm";

import type { Transaction } from "@/db";
import { db } from "@/db";
import {
  accessRule,
  accessTarget,
  externalAccount,
  externalMembership,
} from "@/db/schema/access";
import { member } from "@/db/schema/members";
import {
  getGithubOrgName,
  isGithubConfigured,
} from "@/lib/integrations/github";
import { normalizeGithubLogin } from "@/lib/integrations/github-members";
import type { GithubUserById } from "@/lib/integrations/github-org";
import {
  GithubTargetMissingError,
  getGithubUserById,
  getGithubUserByLogin,
  getGithubUserNames,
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
  collectRepoSnapshot,
  isRepoPermissionStillNeeded,
  listRepoDiscrepancies,
  listRepoMismatchOperations,
  persistTeamRepos,
} from "./github-repos";
import type { TeamRepoRow } from "./github-repos";
import {
  buildGithubScan,
  collectMissingLogins,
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

const LOOKUP_CONCURRENCY = 5;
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
  /** Absent when repository permissions couldn't be read: the old snapshot stays. */
  teamRepos?: TeamRepoRow[];
  /** Only a full scan reads the list. */
  outsideCollaboratorIds?: string[];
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
  options: { teamKnown: boolean },
): Promise<ScannedMembership[]> {
  const lookups = invitees.flatMap((invitee) =>
    teams.map((team) => ({ invitee, team })),
  );
  const found = await mapWithLimit(
    lookups,
    LOOKUP_CONCURRENCY,
    async ({ invitee, team }) => {
      try {
        const state = await getTeamMembership(team.slug, invitee.login, {
          teamKnown: options.teamKnown,
        });
        return state === null
          ? []
          : [
              {
                accountExternalId: invitee.externalId,
                targetKind: "github_team" as const,
                targetId: team.id,
                state:
                  state.state === "pending"
                    ? ("invited" as const)
                    : ("member" as const),
                level: state.role,
                externalRef: null,
                expiresAt: state.state === "pending" ? invitee.expiresAt : null,
                detail: null,
              },
            ];
      } catch (error) {
        // A team deleted since the catalogue was stored is not a scan failure.
        if (
          error instanceof GithubTargetMissingError &&
          error.kind === "team"
        ) {
          return [];
        }
        throw error;
      }
    },
  );
  return found.flat();
}

async function mapWithLimit<T, R>(
  items: readonly T[],
  limit: number,
  run: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = [];
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next;
      next += 1;
      results[index] = await run(items[index]);
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, worker),
  );
  return results;
}

/**
 * Immediate members of every listed team. A team the REST list returned
 * but GraphQL can't resolve is retried once, then fails the scan: publishing
 * it as deleted would suggest re-adding everyone.
 */
async function listTeamMembersReliably(
  teams: readonly { id: number; nodeId: string; name: string }[],
) {
  const members = await listTeamImmediateMembers([...teams]);
  const missing = teams.filter(({ id }) => members.get(id) === null);
  if (missing.length > 0) {
    const retried = await listTeamImmediateMembers(missing);
    for (const team of missing) {
      const list = retried.get(team.id) ?? null;
      if (list === null) {
        throw new Error(
          `GitHub nie zwrócił członków zespołu „${team.name}”. Spróbuj ponownie za chwilę.`,
        );
      }
      members.set(team.id, list);
    }
  }
  return members;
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
    getInstallationHealth().catch((error: unknown) =>
      error instanceof RequestError &&
      (error.status === 401 || error.status === 403)
        ? "denied"
        : null,
    ),
    loadUnlinkedMemberLogins(),
    loadStoredHandles(),
  ]);
  const teamMembers = await listTeamMembersReliably(teams);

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
    canManageTeams:
      health === null ? true : health !== "denied" && canManageMembers(health),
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
  // Live slugs only: the stored catalogue may still list a deleted team.
  const referenced = await loadReferencedTeamIds();
  const managedLive = teams
    .filter(
      (team) => referenced.has(String(team.id)) || team.name === KN_SOLVRO_TEAM,
    )
    .map((team) => ({ id: String(team.id), slug: team.slug }));
  const pendingTeams = await pendingTeamMemberships(invitees, managedLive, {
    teamKnown: true,
  });
  // Children inherit their parents' repository access, so ancestors are read too.
  const byId = new Map(teams.map((team) => [team.id, team]));
  const withAncestors = new Map(managedLive.map((team) => [team.id, team]));
  for (const { id } of managedLive) {
    let parentId = byId.get(Number(id))?.parentId ?? null;
    while (parentId !== null && !withAncestors.has(String(parentId))) {
      const parent = byId.get(parentId);
      if (parent === undefined) {
        break;
      }
      withAncestors.set(String(parent.id), {
        id: String(parent.id),
        slug: parent.slug,
      });
      parentId = parent.parentId;
    }
  }
  const repos = await collectRepoSnapshot([...withAncestors.values()]);
  const scannedIds = new Set(
    result.accounts.map(({ externalId }) => externalId),
  );
  const allAccounts = [
    ...result.accounts,
    ...(repos?.accounts.filter(
      ({ externalId }) => !scannedIds.has(externalId),
    ) ?? []),
  ];
  // Linked accounts can be outside the organization and all repositories.
  // Resolve unseen identities by ID so an old login can never select a new owner.
  const seenIds = new Set(allAccounts.map(({ externalId }) => externalId));
  const linked = await db
    .select({ externalId: externalAccount.externalId })
    .from(externalAccount)
    .where(
      and(
        eq(externalAccount.provider, "github"),
        isNotNull(externalAccount.memberId),
      ),
    );
  const unseenIds = linked
    .map(({ externalId }) => externalId)
    .filter((id) => !seenIds.has(id) && !isEmailAccountId(id));
  for (
    let offset = 0;
    offset < unseenIds.length;
    offset += LOOKUP_CONCURRENCY
  ) {
    const users = await Promise.all(
      unseenIds
        .slice(offset, offset + LOOKUP_CONCURRENCY)
        .map(async (id) => getGithubUserById(Number(id))),
    );
    for (const user of users) {
      if (user !== null) {
        allAccounts.push(userAccount(user, { isBot: user.type === "Bot" }));
      }
    }
  }
  const extra: GithubScanExtra = {
    renames: findRenames(allAccounts, storedHandles),
    teamRepos: repos?.teamRepos,
    outsideCollaboratorIds: outsideCollaborators.map(({ id }) => String(id)),
  };
  const names = await getGithubUserNames(allAccounts);
  return {
    ...result,
    accounts: allAccounts.map((account) => ({
      ...account,
      displayName: names.get(account.externalId) ?? account.displayName,
    })),
    memberships: [
      ...result.memberships,
      ...pendingTeams,
      ...(repos?.memberships ?? []),
    ],
    targets: [
      ...result.targets.map((target) =>
        target.kind === "github_org"
          ? {
              ...target,
              metadata: {
                repoPermissions: repos !== null,
                missingLogins: collectMissingLogins(
                  memberLogins,
                  resolver.cache,
                ),
              },
            }
          : target,
      ),
      ...(repos?.targets ?? []),
    ],
    scannedTargetKinds:
      repos === null
        ? result.scannedTargetKinds
        : [...(result.scannedTargetKinds ?? []), "github_repo"],
    extra,
  };
}

async function loadReferencedTeamIds(): Promise<Set<string>> {
  const rows = await db
    .select({ id: accessRule.targetId })
    .from(accessRule)
    .where(eq(accessRule.targetKind, "github_team"));
  return new Set(rows.map(({ id }) => id));
}

/**
 * Whether a full scan reads the team's repositories: a managed team or an
 * ancestor of one.
 */
export async function isScannedRepoTeam(teamId: string): Promise<boolean> {
  const [referenced, teams] = await Promise.all([
    loadReferencedTeamIds(),
    db
      .select()
      .from(accessTarget)
      .where(
        and(
          eq(accessTarget.provider, "github"),
          eq(accessTarget.kind, "github_team"),
          isNull(accessTarget.deletedAt),
        ),
      ),
  ]);
  const parents = new Map(
    teams.map((row) => [row.externalId, row.parentExternalId]),
  );
  const seen = new Set<string>();
  return teams
    .filter(
      (row) => referenced.has(row.externalId) || row.label === KN_SOLVRO_TEAM,
    )
    .some((row) => {
      for (
        let current: string | null | undefined = row.externalId;
        current !== null && current !== undefined && !seen.has(current);
        current = parents.get(current)
      ) {
        if (current === teamId) {
          return true;
        }
        seen.add(current);
      }
      return false;
    });
}

/** Stored teams whose membership matters for planning: those referenced by rules plus "KN Solvro". */
async function loadManagedTeams(): Promise<
  { id: string; slug: string; label: string }[]
> {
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
  const referencedIds = await loadReferencedTeamIds();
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
    // This refresh reads neither repository collaborators nor the list of
    // outside collaborators, so what a full scan stored about them stays.
    const previous = await loadStoredAccess(externalId);
    memberships.push(...previous.repositories);
    accounts.push(
      userAccount(user, {
        isBot: user.type === "Bot",
        isOwner: orgState?.role === "admin" && orgState.state === "active",
        // Someone in the organization is not an outside collaborator.
        metadata: orgState === null ? previous.metadata : {},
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
          { teamKnown: false },
        )),
      );
      continue;
    }
    memberships.push(
      orgMembershipOf(externalId, org, "member"),
      ...(await pendingTeamMemberships(
        [{ externalId, login: user.login, expiresAt: null }],
        teams,
        { teamKnown: false },
      )),
    );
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

async function loadStoredAccess(externalId: string): Promise<{
  metadata: Record<string, unknown>;
  repositories: ScannedMembership[];
}> {
  const account = await db.query.externalAccount.findFirst({
    where: and(
      eq(externalAccount.provider, "github"),
      eq(externalAccount.externalId, externalId),
    ),
  });
  if (account === undefined) {
    return { metadata: {}, repositories: [] };
  }
  const rows = await db.query.externalMembership.findMany({
    where: and(
      eq(externalMembership.externalAccountId, account.id),
      eq(externalMembership.targetKind, "github_repo"),
    ),
  });
  return {
    metadata: account.metadata,
    repositories: rows.map((row) => ({
      accountExternalId: externalId,
      targetKind: row.targetKind,
      targetId: row.targetId,
      state: row.state,
      level: row.accessLevel,
      externalRef: row.externalRef,
      expiresAt: row.expiresAt,
      detail: row.detail,
    })),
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
 * changes in the audit log. Linked profiles are mirrored by upsertAccounts.
 */
async function persistGithubScan(
  tx: Transaction,
  result: ScanResult,
  scanStartedAt: Date,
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
        detail: `Zmiana loginu GitHub z ${rename.from} na ${rename.to}.`,
      });
    }
    if (result.extra.teamRepos !== undefined) {
      await persistTeamRepos(tx, result.extra.teamRepos, scanStartedAt);
    }
    if (result.extra.outsideCollaboratorIds !== undefined) {
      await forgetFormerCollaborators(tx, result.extra.outsideCollaboratorIds);
    }
  }
}

/** Accounts a full scan no longer sees keep their row, but not the mark. */
async function forgetFormerCollaborators(
  tx: Transaction,
  currentIds: readonly string[],
): Promise<void> {
  await tx
    .update(externalAccount)
    .set({
      metadata: sql`${externalAccount.metadata} - 'outsideCollaborator'`,
    })
    .where(
      and(
        eq(externalAccount.provider, "github"),
        sql`${externalAccount.metadata}->>'outsideCollaborator' = 'true'`,
        currentIds.length > 0
          ? notInArray(externalAccount.externalId, [...currentIds])
          : undefined,
      ),
    );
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
  listDiscrepancies: async (context) => [
    ...(await listGithubIdentityDiscrepancies(context)),
    ...(await listRepoDiscrepancies(context)),
  ],
  listTargetOperations: listRepoMismatchOperations,
  isOperationStillNeeded: async (operation) =>
    isRepoPermissionStillNeeded(operation),
};
