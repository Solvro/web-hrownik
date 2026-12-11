import { and, asc, eq, isNotNull, isNull, ne } from "drizzle-orm";

import type { DatabaseExecutor } from "@/db";
import { db } from "@/db";
import { externalAccount } from "@/db/schema/access";
import { member } from "@/db/schema/members";
import { isGithubConfigured } from "@/lib/integrations/github";
import {
  githubLoginEquals,
  normalizeGithubLogin,
} from "@/lib/integrations/github-members";
import { getGithubUserByLogin } from "@/lib/integrations/github-org";
import { GithubRateLimitError } from "@/lib/integrations/github-rate-limit";
import { accessIdSchema } from "@/lib/schemas/access";

import { recordAccessEvent } from "../audit";
import type { Discrepancy, TargetRef } from "../types";
import { readMissingLogins } from "./github-scan";
import type { ProviderDiscrepancyContext } from "./types";

/**
 * Members sharing a GitHub login (case-insensitive). The login can't be
 * linked to either of them automatically, so the board has to decide.
 */
export async function listGithubLoginCollisions(
  executor: DatabaseExecutor = db,
): Promise<Map<string, { id: string; fullName: string }[]>> {
  const rows = await executor
    .select({
      id: member.id,
      fullName: member.fullName,
      login: member.githubUsername,
    })
    .from(member)
    .where(isNotNull(member.githubUsername))
    .orderBy(asc(member.createdAt), asc(member.id));
  const byLogin = new Map<string, { id: string; fullName: string }[]>();
  for (const { id, fullName, login } of rows) {
    const key = normalizeGithubLogin(login ?? "");
    if (key !== "") {
      byLogin.set(key, [...(byLogin.get(key) ?? []), { id, fullName }]);
    }
  }
  return new Map([...byLogin].filter(([, members]) => members.length > 1));
}

/** Members whose login is saved, as far as the missing-login check needs them. */
interface MemberLogin {
  id: string;
  login: string | null;
}

/**
 * One `missing_identity` per member (not linked, not inactive) whose login
 * the last scan found no GitHub user for. Logins that collide are left to
 * the collision discrepancy.
 */
export function buildMissingLoginDiscrepancies(input: {
  members: readonly MemberLogin[];
  missingLogins: ReadonlySet<string>;
  linkedMembers: ReadonlySet<string>;
  /** Members the board withheld GitHub access from (`skip` exception). */
  skippedMembers?: ReadonlySet<string>;
  collidingLogins: ReadonlySet<string>;
  rootTarget: TargetRef | null;
}): Discrepancy[] {
  return input.members.flatMap(({ id, login }) => {
    const key = normalizeGithubLogin(login ?? "");
    if (
      !input.missingLogins.has(key) ||
      input.collidingLogins.has(key) ||
      input.linkedMembers.has(id) ||
      input.skippedMembers?.has(id) === true
    ) {
      return [];
    }
    return [
      {
        key: `missing_identity|github|${id}|-|login_not_found`,
        kind: "missing_identity" as const,
        provider: "github" as const,
        memberId: id,
        account: null,
        target: input.rootTarget,
        expected: null,
        actual: null,
        operations: [],
        delegatedProjectId: null,
        candidates: [],
        details: { reason: "login_not_found", login: login?.trim() ?? key },
      },
    ];
  });
}

/** Discrepancies the generic engine can't express: unresolved identity of members. */
export async function listGithubIdentityDiscrepancies(
  context: ProviderDiscrepancyContext,
): Promise<Discrepancy[]> {
  // A renamed organization leaves its old (deleted) target with stale metadata.
  const rootTarget = context.targets.find(
    ({ target, deletedAt }) =>
      target.kind === "github_org" && deletedAt === null,
  );
  const missingLogins = readMissingLogins(rootTarget?.metadata);
  const collisions = await listGithubLoginCollisions();
  if (collisions.size === 0 && missingLogins.size === 0) {
    return [];
  }
  const linkedMembers = new Set(
    context.accounts.flatMap(({ memberId }) =>
      memberId === null ? [] : [memberId],
    ),
  );
  const discrepancies: Discrepancy[] = [];
  for (const [login, members] of collisions) {
    const account = context.accounts.find(
      ({ handle }) => handle !== null && normalizeGithubLogin(handle) === login,
    );
    for (const { id, fullName } of members) {
      if (linkedMembers.has(id)) {
        continue;
      }
      discrepancies.push({
        key: `missing_identity|github|${id}|-|login_collision`,
        kind: "missing_identity",
        provider: "github",
        memberId: id,
        account:
          account === undefined
            ? null
            : {
                accountId: account.id,
                externalId: account.externalId,
                handle: account.handle,
                displayName: account.displayName,
              },
        target: rootTarget?.target ?? null,
        expected: null,
        actual: null,
        operations: [],
        delegatedProjectId: null,
        candidates: members
          .filter((other) => other.id !== id)
          .map((other) => ({
            memberId: other.id,
            fullName: other.fullName,
            field: "githubUsername" as const,
          })),
        details: {
          reason: "login_collision",
          login,
          memberName: fullName,
          memberIds: members.map((other) => other.id),
        },
      });
    }
  }
  if (missingLogins.size > 0) {
    const members = await db
      .select({ id: member.id, login: member.githubUsername })
      .from(member)
      .where(
        and(isNotNull(member.githubUsername), ne(member.status, "inactive")),
      )
      .orderBy(asc(member.createdAt), asc(member.id));
    discrepancies.push(
      ...buildMissingLoginDiscrepancies({
        members,
        missingLogins,
        linkedMembers,
        skippedMembers: new Set(
          context.exceptions.flatMap((exception) =>
            exception.kind === "skip" &&
            exception.provider === "github" &&
            exception.target.kind === "github_org" &&
            exception.memberId !== null &&
            (exception.expiresAt === null || exception.expiresAt > context.now)
              ? [exception.memberId]
              : [],
          ),
        ),
        collidingLogins: new Set(collisions.keys()),
        rootTarget: rootTarget?.target ?? null,
      }),
    );
  }
  return discrepancies;
}

export interface GithubLoginRenameProposal {
  accountId: string;
  memberId: string;
  memberName: string;
  /** What `member.github_username` says now. */
  currentLogin: string | null;
  /** The linked account's login on GitHub. */
  githubLogin: string;
}

/**
 * Linked accounts whose login differs from the member's profile — after a
 * rename on GitHub, or a manual link by the board.
 */
export async function listGithubLoginRenames(
  executor: DatabaseExecutor = db,
): Promise<GithubLoginRenameProposal[]> {
  const rows = await executor
    .select({
      accountId: externalAccount.id,
      handle: externalAccount.handle,
      memberId: member.id,
      memberName: member.fullName,
      login: member.githubUsername,
    })
    .from(externalAccount)
    .innerJoin(member, eq(member.id, externalAccount.memberId))
    .where(
      and(
        eq(externalAccount.provider, "github"),
        isNotNull(externalAccount.handle),
      ),
    );
  return rows.flatMap((row) =>
    row.handle !== null &&
    normalizeGithubLogin(row.handle) !== normalizeGithubLogin(row.login ?? "")
      ? [
          {
            accountId: row.accountId,
            memberId: row.memberId,
            memberName: row.memberName,
            currentLogin: row.login,
            githubLogin: row.handle,
          },
        ]
      : [],
  );
}

/**
 * Makes the profile follow the linked account's login. Changes no access;
 * the caller re-attributes activity to the new login.
 */
export async function acceptLoginRename(
  executor: DatabaseExecutor,
  accountId: string,
  actorMemberId: string | null,
): Promise<{ memberId: string; login: string }> {
  const account = await executor.query.externalAccount.findFirst({
    where: eq(externalAccount.id, accessIdSchema.parse(accountId)),
  });
  if (
    account?.provider !== "github" ||
    account.memberId === null ||
    account.handle === null
  ) {
    throw new Error("To konto GitHub nie jest powiązane z członkiem.");
  }
  const login = account.handle;
  const clash = await executor
    .select({ id: member.id })
    .from(member)
    .where(
      and(
        ne(member.id, account.memberId),
        githubLoginEquals(member.githubUsername, login),
      ),
    )
    // Locks conflicting rows, so a concurrent edit can't slip in between
    // this check and the update.
    .for("update")
    .limit(1);
  if (clash.length > 0) {
    throw new Error(
      "Ten login jest już zapisany u innego członka. Najpierw rozwiąż ten konflikt.",
    );
  }
  const current = await executor.query.member.findFirst({
    where: eq(member.id, account.memberId),
  });
  await executor
    .update(member)
    .set({ githubUsername: login })
    .where(eq(member.id, account.memberId));
  await recordAccessEvent(executor, {
    provider: "github",
    action: "login_rename_accepted",
    externalAccountId: account.id,
    memberId: account.memberId,
    subjectSnapshot: {
      memberName: current?.fullName ?? null,
      account: {
        accountId: account.id,
        externalId: account.externalId,
        handle: login,
        displayName: account.displayName,
      },
    },
    detail:
      current?.githubUsername == null
        ? `Login GitHub w profilu ustawiony na ${login}.`
        : `Zmiana loginu GitHub w profilu z ${current.githubUsername} na ${login}.`,
    triggeredByMemberId: actorMemberId,
  });
  return { memberId: account.memberId, login };
}

export interface ResolvedGithubAccount {
  externalId: string;
  handle: string;
  avatarUrl: string;
}

export interface GithubAccountResolution {
  account: ResolvedGithubAccount | null;
  /** GitHub could not be asked (as opposed to "no such login"). */
  unavailable: boolean;
}

function isTransientGithubError(error: unknown): boolean {
  const status =
    typeof error === "object" && error !== null && "status" in error
      ? (error as { status: unknown }).status
      : undefined;
  return (
    !(error instanceof GithubRateLimitError) &&
    (typeof status !== "number" || status >= 500)
  );
}

/**
 * Looks a login up on GitHub for linking a member whose account isn't in
 * the inventory yet. Soft: saving the member never depends on GitHub, so a
 * failure (after one quick retry of network/5xx errors) is reported as
 * `unavailable` instead of thrown.
 */
export async function resolveGithubAccount(
  login: string | null,
): Promise<GithubAccountResolution> {
  const trimmed = login?.trim() ?? "";
  if (trimmed === "" || !isGithubConfigured()) {
    return { account: null, unavailable: false };
  }
  for (let attempt = 0; ; attempt++) {
    try {
      const user = await getGithubUserByLogin(trimmed);
      return {
        account:
          user === null
            ? null
            : {
                externalId: String(user.id),
                handle: user.login,
                avatarUrl: user.avatarUrl,
              },
        unavailable: false,
      };
    } catch (error) {
      if (attempt === 0 && isTransientGithubError(error)) {
        await new Promise((resolve) => setTimeout(resolve, 300));
        continue;
      }
      console.warn("[github] could not resolve a member login:", error);
      return { account: null, unavailable: true };
    }
  }
}

/**
 * Links a freshly created member to the account their login resolved to
 * (the same `matched` link a scan would make), so the diff can already plan
 * the organization invite. Skips when the account belongs to someone else
 * or another member holds the same login: those are for the board.
 */
export async function linkResolvedGithubAccount(
  executor: DatabaseExecutor,
  memberId: string,
  account: ResolvedGithubAccount,
): Promise<void> {
  const sameLogin = await executor
    .select({ id: member.id })
    .from(member)
    .where(
      and(
        ne(member.id, memberId),
        githubLoginEquals(member.githubUsername, account.handle),
      ),
    )
    .limit(1);
  if (sameLogin.length > 0) {
    return;
  }
  const link = {
    memberId,
    disposition: "linked" as const,
    linkSource: "matched" as const,
  };
  // A concurrent scan may insert the same account: never fail on the race.
  const inserted = await executor
    .insert(externalAccount)
    .values({
      provider: "github",
      externalId: account.externalId,
      handle: account.handle,
      avatarUrl: account.avatarUrl,
      matchHints: [
        { field: "githubUsername", value: account.handle, authoritative: true },
      ],
      ...link,
    })
    .onConflictDoNothing({
      target: [externalAccount.provider, externalAccount.externalId],
    })
    .returning({ id: externalAccount.id });
  if (inserted.length > 0) {
    return;
  }
  await executor
    .update(externalAccount)
    .set(link)
    .where(
      and(
        eq(externalAccount.provider, "github"),
        eq(externalAccount.externalId, account.externalId),
        isNull(externalAccount.memberId),
        ne(externalAccount.disposition, "ignored"),
      ),
    );
}
