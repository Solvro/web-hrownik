import { normalizeGithubLogin } from "@/lib/integrations/github-members";
import type {
  FailedOrgInvitation,
  GithubUserById,
  OrgInvitation,
  OrgMember,
  OrgTeam,
  OutsideCollaborator,
  TeamMember,
} from "@/lib/integrations/github-org";

import type { MembershipState } from "../types";
import type {
  ScanResult,
  ScannedAccount,
  ScannedMembership,
  ScannedTarget,
} from "./types";

export const INVITATION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
/** GitHub keeps failed invitations indefinitely; old ones are noise. */
export const FAILED_INVITATION_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

/** Invitations of people known only by e-mail have no GitHub id to key on. */
export function emailAccountId(email: string): string {
  return `email:${email.trim().toLowerCase()}`;
}

export function isEmailAccountId(externalId: string): boolean {
  return externalId.startsWith("email:");
}

/** `failed_reason` is free English text from GitHub. */
export function describeFailedInvitation(reason: string | null): string {
  if (reason === null || reason.trim() === "") {
    return "Zaproszenie nie powiodło się.";
  }
  if (/expired/i.test(reason)) {
    return "Zaproszenie wygasło.";
  }
  if (/two[- ]?factor|2fa/i.test(reason)) {
    return "Organizacja wymaga weryfikacji dwuetapowej (2FA), której ta osoba nie ma włączonej.";
  }
  return `Zaproszenie nie powiodło się (${reason.trim()}).`;
}

function loginHint(login: string): ScannedAccount["matchHints"] {
  return [{ field: "githubUsername", value: login, authoritative: true }];
}

export function userAccount(
  user: { id: number; login: string; avatarUrl: string },
  overrides: Partial<ScannedAccount> = {},
): ScannedAccount {
  return {
    externalId: String(user.id),
    handle: user.login,
    displayName: null,
    avatarUrl: user.avatarUrl,
    isBot: false,
    isOwner: false,
    matchHints: loginHint(user.login),
    metadata: {},
    ...overrides,
  };
}

export interface GithubScanInput {
  org: string;
  members: readonly OrgMember[];
  invitations: readonly OrgInvitation[];
  failedInvitations: readonly FailedOrgInvitation[];
  outsideCollaborators: readonly OutsideCollaborator[];
  teams: readonly OrgTeam[];
  /** `null`: the team vanished between listing and reading its members. */
  teamMembers: ReadonlyMap<number, readonly TeamMember[] | null>;
  /** By lower-case login; `null` means no such GitHub user. */
  resolvedLogins: ReadonlyMap<string, GithubUserById | null>;
  /** Logins HRownik members have on file, to be present in the inventory. */
  memberLogins: readonly string[];
  /** The app may change team membership (Members: write). */
  canManageTeams: boolean;
  /** For ageing out failed invitations; defaults to the current time. */
  now?: Date;
}

/**
 * Member logins that were looked up on GitHub and don't exist (a 404, i.e.
 * a `null` resolution). Logins that weren't looked up never count, and
 * failed lookups throw before reaching this point.
 */
export function collectMissingLogins(
  memberLogins: readonly string[],
  resolved: ReadonlyMap<string, unknown>,
): string[] {
  const missing = new Set<string>();
  for (const login of memberLogins) {
    const key = normalizeGithubLogin(login);
    if (key !== "" && resolved.get(key) === null) {
      missing.add(key);
    }
  }
  return [...missing].toSorted();
}

/**
 * `missingLogins` of the organization target's (unvalidated) metadata, or
 * `null` when no full scan has stored them yet (the answer is unknown).
 */
export function readStoredMissingLogins(metadata: unknown): Set<string> | null {
  const value =
    typeof metadata === "object" && metadata !== null
      ? (metadata as Record<string, unknown>).missingLogins
      : undefined;
  if (!Array.isArray(value)) {
    return null;
  }
  return new Set(
    value.filter((login): login is string => typeof login === "string"),
  );
}

/** `missingLogins` of the organization target's (unvalidated) metadata. */
export function readMissingLogins(metadata: unknown): Set<string> {
  return readStoredMissingLogins(metadata) ?? new Set();
}

export function orgTarget(org: string): ScannedTarget {
  return {
    kind: "github_org",
    externalId: org,
    label: org,
    parentExternalId: null,
    metadata: {},
    manageable: true,
  };
}

export function teamTarget(team: OrgTeam, manageable: boolean): ScannedTarget {
  return {
    kind: "github_team",
    externalId: String(team.id),
    label: team.name,
    parentExternalId: team.parentId === null ? null : String(team.parentId),
    metadata: { slug: team.slug, nodeId: team.nodeId, privacy: team.privacy },
    manageable,
  };
}

/** Org-level state wins: a member is never downgraded by an invitation record. */
const STATE_PRIORITY: Record<MembershipState, number> = {
  member: 3,
  invited: 2,
  invite_failed: 1,
  collaborator: 0,
};

/**
 * Builds the full snapshot from what GitHub returned. Pure, so every
 * special case (owners, bots, invitations known only by e-mail, direct vs
 * inherited team members, vanished teams) is covered without the API.
 */
export function buildGithubScan(input: GithubScanInput): ScanResult {
  const accounts = new Map<string, ScannedAccount>();
  const orgMemberships = new Map<string, ScannedMembership>();
  const knownByLogin = new Map<string, string>();
  const addAccount = (account: ScannedAccount) => {
    if (accounts.has(account.externalId)) {
      return;
    }
    accounts.set(account.externalId, account);
    if (account.handle !== null) {
      knownByLogin.set(
        normalizeGithubLogin(account.handle),
        account.externalId,
      );
    }
  };
  const orgMembership = (
    accountExternalId: string,
    state: MembershipState,
    values: Partial<ScannedMembership> = {},
  ) => {
    const existing = orgMemberships.get(accountExternalId);
    if (
      existing !== undefined &&
      STATE_PRIORITY[existing.state] >= STATE_PRIORITY[state]
    ) {
      return;
    }
    orgMemberships.set(accountExternalId, {
      accountExternalId,
      targetKind: "github_org",
      targetId: input.org,
      state,
      level: null,
      externalRef: null,
      expiresAt: null,
      detail: null,
      ...values,
    });
  };

  for (const orgMember of input.members) {
    addAccount(
      userAccount(orgMember, {
        isBot: orgMember.type === "Bot",
        isOwner: orgMember.role === "admin",
        metadata: { orgRole: orgMember.role },
      }),
    );
    orgMembership(String(orgMember.id), "member");
  }

  for (const collaborator of input.outsideCollaborators) {
    addAccount(
      userAccount(collaborator, { metadata: { outsideCollaborator: true } }),
    );
  }

  const teamMemberships: ScannedMembership[] = [];
  const targets: ScannedTarget[] = [orgTarget(input.org)];
  for (const team of input.teams) {
    const members = input.teamMembers.get(team.id);
    // A team we couldn't read isn't published at all, so it shows up as
    // deleted instead of as an empty team that would "miss" everyone.
    if (members === undefined || members === null) {
      continue;
    }
    targets.push(teamTarget(team, input.canManageTeams));
    for (const teamMember of members) {
      addAccount(
        userAccount(
          { id: teamMember.userId, login: teamMember.login, avatarUrl: "" },
          { avatarUrl: null },
        ),
      );
      teamMemberships.push({
        accountExternalId: String(teamMember.userId),
        targetKind: "github_team",
        targetId: String(team.id),
        state: "member",
        level: teamMember.role,
        externalRef: null,
        expiresAt: null,
        detail: null,
      });
    }
  }

  let unresolvedInvitations = 0;
  const resolve = (login: string): string | null => {
    const key = normalizeGithubLogin(login);
    const known = knownByLogin.get(key);
    if (known !== undefined) {
      return known;
    }
    const user = input.resolvedLogins.get(key);
    if (user === undefined || user === null) {
      return null;
    }
    addAccount(userAccount(user));
    return String(user.id);
  };

  for (const invitation of input.invitations) {
    const expiry = {
      externalRef: String(invitation.id),
      expiresAt: invitation.expiresAt,
    };
    if (invitation.inviteeLogin === null) {
      if (invitation.email === null) {
        unresolvedInvitations += 1;
        continue;
      }
      const externalId = emailAccountId(invitation.email);
      addAccount({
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
      orgMembership(externalId, "invited", expiry);
      continue;
    }
    const externalId = resolve(invitation.inviteeLogin);
    if (externalId === null) {
      unresolvedInvitations += 1;
      continue;
    }
    orgMembership(externalId, "invited", expiry);
  }

  const now = input.now ?? new Date();
  for (const failed of input.failedInvitations) {
    if (
      failed.inviteeLogin === null ||
      (failed.failedAt !== null &&
        now.getTime() - failed.failedAt.getTime() >
          FAILED_INVITATION_MAX_AGE_MS)
    ) {
      continue;
    }
    const externalId = resolve(failed.inviteeLogin);
    if (externalId === null) {
      unresolvedInvitations += 1;
      continue;
    }
    orgMembership(externalId, "invite_failed", {
      externalRef: String(failed.id),
      detail: describeFailedInvitation(failed.failedReason),
    });
  }

  for (const login of input.memberLogins) {
    resolve(login);
  }

  return {
    accounts: [...accounts.values()],
    memberships: [...orgMemberships.values(), ...teamMemberships],
    targets,
    scannedTargetKinds: ["github_org", "github_team"],
    stats: {
      orgMembers: input.members.length,
      invitations: input.invitations.length,
      failedInvitations: input.failedInvitations.length,
      outsideCollaborators: input.outsideCollaborators.length,
      teams: targets.length - 1,
      unreadableTeams: input.teams.length - (targets.length - 1),
      unresolvedInvitations,
    },
  };
}
