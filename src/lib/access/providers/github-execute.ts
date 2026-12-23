import { RequestError } from "@octokit/request-error";
import { and, eq } from "drizzle-orm";

import { db } from "@/db";
import { accessTarget, externalMembership } from "@/db/schema/access";
import {
  githubTeamRepoPermission,
  projectRepository,
} from "@/db/schema/github";
import { getGithubOrgName } from "@/lib/integrations/github";
import {
  GithubTargetMissingError,
  cancelOrgInvitation,
  getGithubUserById,
  getOrgMembershipDetails,
  getRepoById,
  getTeamMembership,
  inviteToOrg,
  listOrgInvitations,
  listOrgTeams,
  removeOrgMember,
  removeRepoCollaborator,
  removeTeamMembership,
  removeTeamRepo,
  setTeamMembership,
  setTeamRepoPermission,
} from "@/lib/integrations/github-org";
import type {
  GrantablePermission,
  TeamRole,
} from "@/lib/integrations/github-org";
import { GithubRateLimitError } from "@/lib/integrations/github-rate-limit";

import type { TargetRef } from "../types";
import {
  INVITATION_TTL_MS,
  emailAccountId,
  isEmailAccountId,
} from "./github-scan";
import type {
  ExecutableOperation,
  MembershipUpdate,
  OperationResult,
} from "./types";

type Success = Extract<OperationResult, { status: "succeeded" }>;

function fail(
  error: string,
  options: { retryable: boolean; retryAfterMs?: number },
): OperationResult {
  return { status: "failed", error, ...options };
}

function describeRequestError(error: RequestError): string[] {
  const data: unknown = error.response?.data;
  if (typeof data !== "object" || data === null) {
    return [];
  }
  return [JSON.stringify(data)];
}

/** Turns anything a GitHub call throws into a Polish, user-facing failure. */
export function toFailure(error: unknown): OperationResult {
  if (error instanceof GithubRateLimitError) {
    return fail(
      "GitHub chwilowo ogranicza liczbę zapytań. Ponowimy to automatycznie.",
      { retryable: true, retryAfterMs: error.retryAfterMs },
    );
  }
  if (error instanceof GithubTargetMissingError) {
    const messages = {
      team: `Zespół „${error.target}” nie istnieje już na GitHubie.`,
      repo: `Repozytorium ${error.target} nie istnieje już na GitHubie.`,
      user: `Konto GitHub @${error.target} nie istnieje.`,
    };
    return fail(messages[error.kind], { retryable: false });
  }
  if (error instanceof RequestError) {
    if (
      error.status === 422 &&
      describeRequestError(error).some((text) =>
        /two[- ]?factor|2fa/i.test(text),
      )
    ) {
      return fail(
        "Organizacja wymaga weryfikacji dwuetapowej (2FA), której ta osoba nie ma włączonej.",
        { retryable: false },
      );
    }
    if (error.status === 401 || error.status === 403) {
      return fail(
        "Aplikacja GitHub nie ma uprawnień do tej operacji. Sprawdź uprawnienia instalacji w ustawieniach integracji.",
        { retryable: false },
      );
    }
    if (error.status === 422) {
      return fail("GitHub odrzucił operację jako niepoprawną.", {
        retryable: false,
      });
    }
    return fail("GitHub jest chwilowo niedostępny. Spróbujemy ponownie.", {
      retryable: true,
    });
  }
  console.warn("[access] unexpected GitHub error:", error);
  return fail("Nieoczekiwany błąd podczas komunikacji z GitHubem.", {
    retryable: true,
  });
}

function numericId(operation: ExecutableOperation): number | null {
  const id = Number(operation.account?.externalId);
  return Number.isSafeInteger(id) ? id : null;
}

/**
 * The account's current login. Operations carry the handle from when they
 * were planned, which a rename may have made stale; the numeric id is the
 * identity. `null` when the GitHub account no longer exists.
 */
async function currentLogin(
  operation: ExecutableOperation,
): Promise<string | null> {
  const id = numericId(operation);
  if (id === null) {
    return null;
  }
  const user = await getGithubUserById(id);
  return user?.login ?? null;
}

/**
 * Runs a team call with the stored slug. A rename since the last scan makes
 * GitHub answer "no such team", so the slug is re-read by id and the call
 * retried once.
 */
async function withTeamSlug<T>(
  teamId: string,
  run: (slug: string) => Promise<T>,
): Promise<T> {
  const slug = await teamSlug(teamId);
  try {
    return await run(slug);
  } catch (error) {
    if (!(error instanceof GithubTargetMissingError) || error.kind !== "team") {
      throw error;
    }
    const teams = await listOrgTeams();
    const live = teams.find(({ id }) => String(id) === teamId);
    if (live === undefined || live.slug === slug) {
      throw error;
    }
    return run(live.slug);
  }
}

async function teamSlug(teamId: string): Promise<string> {
  const stored = await db.query.accessTarget.findFirst({
    where: and(
      eq(accessTarget.provider, "github"),
      eq(accessTarget.kind, "github_team"),
      eq(accessTarget.externalId, teamId),
    ),
  });
  const slug: unknown = stored?.metadata.slug;
  if (typeof slug === "string" && slug !== "") {
    return slug;
  }
  const teams = await listOrgTeams();
  const live = teams.find(({ id }) => String(id) === teamId);
  if (live === undefined) {
    throw new GithubTargetMissingError("team", stored?.label ?? teamId);
  }
  return live.slug;
}

function teamRole(operation: ExecutableOperation): TeamRole {
  return operation.level === "maintainer" ? "maintainer" : "member";
}

function orgTarget(): TargetRef {
  const org = getGithubOrgName();
  if (org === null) {
    throw new Error("Integracja GitHub nie jest skonfigurowana.");
  }
  return { provider: "github", kind: "github_org", id: org };
}

async function pendingInvitation(
  login: string,
): Promise<MembershipUpdate | null> {
  const lower = login.toLowerCase();
  const invitations = await listOrgInvitations();
  const invitation = invitations.find(
    ({ inviteeLogin }) => inviteeLogin?.toLowerCase() === lower,
  );
  return invitation === undefined
    ? null
    : {
        state: "invited",
        externalRef: String(invitation.id),
        expiresAt: invitation.expiresAt,
      };
}

async function invite(operation: ExecutableOperation): Promise<Success> {
  const id = numericId(operation);
  if (id === null) {
    throw new GithubTargetMissingError(
      "user",
      operation.account?.handle ?? "?",
    );
  }
  const result = await inviteToOrg(id);
  if (!result.alreadyDone) {
    return {
      status: "succeeded",
      membership: {
        state: "invited",
        externalRef: String(result.invitationId),
        expiresAt: new Date(
          (result.createdAt ?? new Date()).getTime() + INVITATION_TTL_MS,
        ),
      },
    };
  }
  // The invitation (or membership) existed already: record what is true.
  const login = await currentLogin(operation);
  if (login === null) {
    throw new GithubTargetMissingError(
      "user",
      operation.account?.handle ?? "?",
    );
  }
  const membership = await getOrgMembershipDetails(login);
  if (membership?.state === "pending") {
    return {
      status: "succeeded",
      detail: "Zaproszenie już czekało na akceptację.",
      membership: (await pendingInvitation(login)) ?? { state: "invited" },
    };
  }
  return {
    status: "succeeded",
    detail: "Osoba jest już w organizacji.",
    membership: { state: "member" },
  };
}

async function grantTeam(operation: ExecutableOperation): Promise<Success> {
  const login = await currentLogin(operation);
  if (login === null) {
    throw new GithubTargetMissingError(
      "user",
      operation.account?.handle ?? "?",
    );
  }
  const role = teamRole(operation);
  const result = await withTeamSlug(operation.target.id, async (slug) =>
    setTeamMembership(slug, login, role),
  );
  if (result.state === "active") {
    return {
      status: "succeeded",
      membership: { state: "member", level: role },
    };
  }
  // Not in the org yet: GitHub invited them, and the team follows acceptance.
  const invitation = (await pendingInvitation(login)) ?? { state: "invited" };
  return {
    status: "succeeded",
    detail:
      "Wysłaliśmy zaproszenie do organizacji. Dodamy tę osobę do zespołu, gdy je przyjmie.",
    membership: {
      state: "invited",
      level: role,
      expiresAt: invitation.expiresAt ?? null,
    },
    memberships: [{ target: orgTarget(), update: invitation }],
  };
}

async function removeFromPlatform(
  operation: ExecutableOperation,
): Promise<Success> {
  const login = await currentLogin(operation);
  const membership =
    login === null ? null : await getOrgMembershipDetails(login);
  if (login === null || membership === null) {
    return { status: "succeeded", detail: "Konta już nie ma w organizacji." };
  }
  // The planner protects owners already; this guards stale operations.
  if (membership.role === "admin") {
    throw new OwnerRemovalError();
  }
  await removeOrgMember(login);
  return { status: "succeeded" };
}

class OwnerRemovalError extends Error {
  constructor() {
    super("Organization owners are never removed by HRownik");
    this.name = "OwnerRemovalError";
  }
}

async function cancelEmailInvite(externalId: string): Promise<Success> {
  const invitations = await listOrgInvitations();
  const current = invitations.find(
    ({ email }) => email !== null && emailAccountId(email) === externalId,
  );
  if (current !== undefined) {
    const { alreadyDone } = await cancelOrgInvitation(current.id);
    if (!alreadyDone) {
      return { status: "succeeded" };
    }
  }
  return { status: "succeeded", detail: "Zaproszenia już nie ma." };
}

async function cancelInvite(operation: ExecutableOperation): Promise<Success> {
  const reference = Number(operation.actual?.externalRef);
  if (Number.isSafeInteger(reference) && reference > 0) {
    const { alreadyDone } = await cancelOrgInvitation(reference);
    if (!alreadyDone) {
      return { status: "succeeded" };
    }
  }
  // No invitation id on record (e.g. created by a team grant), or an outdated
  // one (sent again since the last scan): DELETE of the membership also
  // withdraws a pending invitation, but would remove someone who accepted in
  // the meantime, so only a still-pending one is touched.
  // An invitation sent to an e-mail address has no user to check instead.
  const externalId = operation.account?.externalId;
  if (externalId !== undefined && isEmailAccountId(externalId)) {
    return cancelEmailInvite(externalId);
  }
  const login = await currentLogin(operation);
  const membership =
    login === null ? null : await getOrgMembershipDetails(login);
  if (login === null || membership === null) {
    return { status: "succeeded", detail: "Zaproszenia już nie ma." };
  }
  if (membership.state !== "pending") {
    return {
      status: "succeeded",
      detail: "Zaproszenie zostało już przyjęte.",
      membership: { state: "member" },
    };
  }
  await removeOrgMember(login);
  return { status: "succeeded" };
}

async function removeFromTeam(
  operation: ExecutableOperation,
): Promise<Success> {
  const login = await currentLogin(operation);
  if (login !== null) {
    await withTeamSlug(operation.target.id, async (slug) =>
      removeTeamMembership(slug, login),
    );
  }
  return { status: "succeeded" };
}

const GRANTABLE = new Set(["pull", "triage", "push", "maintain"]);

async function repoFullName(repoId: string): Promise<string> {
  const stored = await db.query.projectRepository.findFirst({
    where: eq(projectRepository.githubRepoId, repoId),
  });
  if (stored === undefined) {
    throw new GithubTargetMissingError("repo", repoId);
  }
  const live = /^[1-9]\d*$/.test(repoId)
    ? await getRepoById(Number(repoId))
    : null;
  if (live === null || String(live.id) !== repoId) {
    throw new GithubTargetMissingError("repo", repoId);
  }
  return live.fullName;
}

/**
 * Team permission on a repository (`level` null removes the team), or —
 * without a grantee — removal of a direct collaborator. Never grants admin.
 */
async function setRepoAccess(operation: ExecutableOperation): Promise<Success> {
  const fullName = await repoFullName(operation.target.id);
  const [owner, repo] = fullName.split("/");
  if (operation.grantee === null) {
    const login = await currentLogin(operation);
    if (login !== null) {
      await removeRepoCollaborator(owner, repo, login);
    }
    await db
      .delete(externalMembership)
      .where(
        and(
          eq(
            externalMembership.externalAccountId,
            operation.account?.accountId ?? "",
          ),
          eq(externalMembership.targetKind, "github_repo"),
          eq(externalMembership.targetId, operation.target.id),
        ),
      );
    return { status: "succeeded" };
  }
  const teamId = operation.grantee.id;
  const level = operation.level;
  if (level === null) {
    await withTeamSlug(teamId, async (slug) =>
      removeTeamRepo(slug, owner, repo),
    );
  } else {
    if (!GRANTABLE.has(level)) {
      throw new UngrantablePermissionError();
    }
    await withTeamSlug(teamId, async (slug) =>
      setTeamRepoPermission(slug, owner, repo, level as GrantablePermission),
    );
  }
  const where = and(
    eq(githubTeamRepoPermission.teamId, teamId),
    eq(githubTeamRepoPermission.repoId, operation.target.id),
  );
  await db.delete(githubTeamRepoPermission).where(where);
  if (level !== null) {
    await db
      .insert(githubTeamRepoPermission)
      .values({ teamId, repoId: operation.target.id, permission: level });
  }
  return { status: "succeeded" };
}

class UngrantablePermissionError extends Error {
  constructor() {
    super("HRownik never grants admin on repositories");
    this.name = "UngrantablePermissionError";
  }
}

export async function executeGithubOperation(
  operation: ExecutableOperation,
): Promise<OperationResult> {
  try {
    switch (operation.kind) {
      case "invite": {
        return await invite(operation);
      }
      case "cancel_invite": {
        return await cancelInvite(operation);
      }
      case "remove_from_platform": {
        return await removeFromPlatform(operation);
      }
      case "add":
      case "set_level": {
        return await grantTeam(operation);
      }
      case "remove": {
        return await removeFromTeam(operation);
      }
      case "set_target_permission": {
        return await setRepoAccess(operation);
      }
    }
  } catch (error) {
    if (error instanceof UngrantablePermissionError) {
      return fail(
        "HRownik nie nadaje uprawnienia administratora do repozytoriów.",
        {
          retryable: false,
        },
      );
    }
    if (error instanceof OwnerRemovalError) {
      return fail("Właścicieli organizacji nie usuwamy z poziomu HRownika.", {
        retryable: false,
      });
    }
    return toFailure(error);
  }
}

/** Cheap pre-check so already-applied removals and level changes skip the write. */
export async function readGithubLiveState(
  operation: ExecutableOperation,
): Promise<"applied" | "not_applied" | "unknown"> {
  try {
    const login = await currentLogin(operation);
    switch (operation.kind) {
      case "cancel_invite": {
        // Accepted in the meantime counts as done; the next scan shows the member.
        const membership =
          login === null ? null : await getOrgMembershipDetails(login);
        return membership?.state === "pending" ? "not_applied" : "applied";
      }
      case "remove_from_platform": {
        return login === null || (await getOrgMembershipDetails(login)) === null
          ? "applied"
          : "not_applied";
      }
      case "remove": {
        return login === null ||
          (await withTeamSlug(operation.target.id, async (slug) =>
            getTeamMembership(slug, login),
          )) === null
          ? "applied"
          : "not_applied";
      }
      case "set_level":
      case "add": {
        if (login === null) {
          return "unknown";
        }
        const current = await withTeamSlug(operation.target.id, async (slug) =>
          getTeamMembership(slug, login),
        );
        return current?.state === "active" &&
          current.role === teamRole(operation)
          ? "applied"
          : "not_applied";
      }
      case "invite":
      case "set_target_permission": {
        return "unknown";
      }
    }
  } catch {
    // The write path reports real problems with proper messages.
    return "unknown";
  }
}
