import { and, eq, ne } from "drizzle-orm";

import { db } from "@/db";
import type { DatabaseExecutor } from "@/db";
import { accessLinkRequest, externalAccount } from "@/db/schema/access";
import { member } from "@/db/schema/members";
import { reattributeActivityForMember } from "@/lib/integrations/github-activity";
import { githubLoginEquals } from "@/lib/integrations/github-members";

import { AccountLinkConflictError, linkAccountToMember } from "./accounts";
import { syncLinkedGithubProfiles } from "./github-profile";

export interface GithubAccountToLink {
  externalId: string;
  handle: string;
  displayName: string | null;
}

/**
 * The HRownik side of linking a GitHub account to a member: the account link,
 * the profile login (checked against other members) and re-attributed past
 * activity. Database only, so callers can preview it with the access diff.
 */
export async function linkGithubAccountToMember(
  tx: DatabaseExecutor,
  input: {
    memberId: string;
    account: GithubAccountToLink;
    actorMemberId: string | null;
    linkSource: "manual" | "oauth";
  },
): Promise<void> {
  const { memberId, account, actorMemberId, linkSource } = input;
  const clash = await tx
    .select({ id: member.id })
    .from(member)
    .where(
      and(
        ne(member.id, memberId),
        githubLoginEquals(member.githubUsername, account.handle),
      ),
    )
    .limit(1);
  if (clash.length > 0) {
    throw new AccountLinkConflictError(
      "Ten login jest już zapisany u innego członka.",
    );
  }
  await linkAccountToMember(
    tx,
    {
      newAccount: {
        provider: "github",
        externalId: account.externalId,
        handle: account.handle,
        displayName: account.displayName,
      },
    },
    memberId,
    actorMemberId,
    linkSource,
  );
  await tx
    .update(member)
    .set({ githubUsername: account.handle })
    .where(eq(member.id, memberId));
  await reattributeActivityForMember(memberId, account.handle, tx);
}

export type SelfLinkOutcome =
  /** The account was already this member's: nothing changed. */
  | "same"
  /** Linked in HRownik; access changes are left to the board. */
  | "linked"
  /** The account belongs to another member, or its login is taken. */
  | "taken"
  /** The member has another account: waits for the board. */
  | "swap_requested";

export interface SelfLinkIdentity extends GithubAccountToLink {
  avatarUrl: string;
}

/**
 * Handles a member proving ownership of a GitHub account (OAuth). Never
 * touches the platform: a first link only lands in HRownik (the org invite
 * etc. show up as discrepancies for the board) and a different account only
 * creates a request for the board to approve.
 */
export async function selfLinkGithubAccount(
  memberId: string,
  identity: SelfLinkIdentity,
): Promise<SelfLinkOutcome> {
  return db.transaction(async (tx) => {
    const existing = await tx.query.externalAccount.findFirst({
      where: and(
        eq(externalAccount.provider, "github"),
        eq(externalAccount.externalId, identity.externalId),
      ),
    });
    if (existing?.memberId === memberId) {
      // Already done: any open swap request is moot.
      await tx
        .update(accessLinkRequest)
        .set({ status: "superseded", decidedAt: new Date() })
        .where(
          and(
            eq(accessLinkRequest.memberId, memberId),
            eq(accessLinkRequest.provider, "github"),
            eq(accessLinkRequest.status, "pending"),
          ),
        );
      await tx
        .update(externalAccount)
        .set({ handle: identity.handle, displayName: identity.displayName })
        .where(eq(externalAccount.id, existing.id));
      await syncLinkedGithubProfiles(tx, [existing.id]);
      return "same";
    }
    if (existing?.memberId !== null && existing?.memberId !== undefined) {
      return "taken";
    }

    const current = await tx.query.externalAccount.findFirst({
      where: and(
        eq(externalAccount.provider, "github"),
        eq(externalAccount.memberId, memberId),
      ),
    });
    const profile = await tx.query.member.findFirst({
      columns: { githubUsername: true },
      where: eq(member.id, memberId),
    });
    const profileLogin = profile?.githubUsername?.trim() ?? "";
    // A login already on the profile that is not this account's is the same
    // kind of change as a different linked account: the board decides.
    const loginDiffers =
      profileLogin !== "" &&
      profileLogin.toLowerCase() !== identity.handle.toLowerCase();
    if (current === undefined && !loginDiffers) {
      try {
        await tx.transaction(async (nested) =>
          linkGithubAccountToMember(nested, {
            memberId,
            account: identity,
            actorMemberId: memberId,
            linkSource: "oauth",
          }),
        );
      } catch (error) {
        if (error instanceof AccountLinkConflictError) {
          return "taken";
        }
        throw error;
      }
      return "linked";
    }

    await tx
      .update(accessLinkRequest)
      .set({ status: "superseded", decidedAt: new Date() })
      .where(
        and(
          eq(accessLinkRequest.memberId, memberId),
          eq(accessLinkRequest.provider, "github"),
          eq(accessLinkRequest.status, "pending"),
        ),
      );
    await tx.insert(accessLinkRequest).values({
      memberId,
      provider: "github",
      externalId: identity.externalId,
      handle: identity.handle,
      displayName: identity.displayName,
      avatarUrl: identity.avatarUrl === "" ? null : identity.avatarUrl,
    });
    return "swap_requested";
  });
}
