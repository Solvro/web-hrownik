import type {
  MembershipAddedEvent,
  MembershipEvent,
} from "@octokit/webhooks-types";

import type { MembershipChange } from "@/lib/access/webhooks";
import { applyMembershipChanges } from "@/lib/access/webhooks";
import { getTeamMembership } from "@/lib/integrations/github-org";
import {
  isOwnOrganization,
  webhookAccount,
} from "@/lib/integrations/github-webhooks/accounts";

/**
 * Team membership events. They carry no role, so the caller passes the
 * team role it read (or `member` when unknown).
 */
export async function teamMembershipChanges(
  event: MembershipEvent,
  role: "member" | "maintainer",
): Promise<MembershipChange[]> {
  const targetId = String(event.team.id);
  if (event.action === "removed") {
    return [
      {
        kind: "removed",
        accountExternalId: String(event.member.id),
        targetKind: "github_team",
        targetId,
      },
    ];
  }
  return [
    {
      kind: "membership",
      account: await webhookAccount(event.member),
      membership: {
        targetKind: "github_team",
        targetId,
        state: "member",
        level: role,
        externalRef: null,
        expiresAt: null,
        detail: null,
      },
    },
  ];
}

async function readTeamRole(
  event: MembershipAddedEvent,
): Promise<"member" | "maintainer"> {
  try {
    const live = await getTeamMembership(event.team.slug, event.member.login);
    return live?.role ?? "member";
  } catch (error) {
    // The scan reconciles the level.
    console.warn("[github] could not read the team role:", error);
    return "member";
  }
}

export async function handleMembershipEvent(
  event: MembershipEvent,
): Promise<void> {
  if (event.scope !== "team" || !isOwnOrganization(event.organization.login)) {
    return;
  }
  const role = event.action === "added" ? await readTeamRole(event) : "member";
  await applyMembershipChanges(
    "github",
    await teamMembershipChanges(event, role),
  );
}
