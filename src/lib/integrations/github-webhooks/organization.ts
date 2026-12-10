import type { OrganizationEvent } from "@octokit/webhooks-types";

import {
  INVITATION_TTL_MS,
  emailAccountId,
  userAccount,
} from "@/lib/access/providers/github-scan";
import type { MembershipChange } from "@/lib/access/webhooks";
import { applyMembershipChanges } from "@/lib/access/webhooks";
import { isOwnOrganization } from "@/lib/integrations/github-webhooks/accounts";

/** The part of `organization` events that changes the org membership snapshot. */
export function organizationChanges(
  event: OrganizationEvent,
): MembershipChange[] {
  const org = event.organization.login;
  switch (event.action) {
    case "member_added": {
      const { user, role } = event.membership;
      const owner = role === "admin";
      return [
        {
          kind: "membership",
          account: userAccount(
            { id: user.id, login: user.login, avatarUrl: user.avatar_url },
            {
              isBot: user.type === "Bot",
              isOwner: owner,
              metadata: { orgRole: owner ? "admin" : "member" },
            },
          ),
          membership: {
            targetKind: "github_org",
            targetId: org,
            state: "member",
            level: null,
            externalRef: null,
            expiresAt: null,
            detail: null,
          },
        },
      ];
    }
    case "member_removed": {
      return [
        {
          kind: "left",
          accountExternalId: String(event.membership.user.id),
        },
      ];
    }
    case "member_invited": {
      const { invitation, user } = event;
      const account =
        (invitation.login as string | null) === null &&
        invitation.email !== null
          ? {
              externalId: emailAccountId(invitation.email),
              handle: null,
              displayName: invitation.email,
              avatarUrl: null,
              isBot: false,
              isOwner: false,
              matchHints: [
                {
                  field: "email" as const,
                  value: invitation.email,
                  authoritative: false,
                },
              ],
              metadata: { inviteEmail: invitation.email },
            }
          : userAccount({
              id: user.id,
              login: user.login,
              avatarUrl: user.avatar_url,
            });
      return [
        {
          kind: "membership",
          account,
          membership: {
            targetKind: "github_org",
            targetId: org,
            state: "invited",
            level: null,
            externalRef: String(invitation.id),
            expiresAt: new Date(
              new Date(invitation.created_at).getTime() + INVITATION_TTL_MS,
            ),
            detail: null,
          },
        },
      ];
    }
    case "deleted":
    case "renamed": {
      return [];
    }
  }
}

export async function handleOrganizationEvent(
  event: OrganizationEvent,
): Promise<void> {
  if (event.action === "renamed") {
    // The root target of the snapshot is the login from GITHUB_ORG, which
    // only a deployment change can update.
    if (isOwnOrganization(event.changes.login.from)) {
      console.warn(
        `[github] organization renamed from ${event.changes.login.from} to ${event.organization.login}; update GITHUB_ORG`,
      );
    }
    return;
  }
  if (!isOwnOrganization(event.organization.login)) {
    return;
  }
  const changes = organizationChanges(event);
  if (changes.length > 0) {
    await applyMembershipChanges("github", changes);
  }
}
