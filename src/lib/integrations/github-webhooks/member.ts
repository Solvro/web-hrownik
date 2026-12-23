import type { MemberEvent } from "@octokit/webhooks-types";

import type { MembershipChange } from "@/lib/access/webhooks";
import { applyMembershipChanges } from "@/lib/access/webhooks";
import {
  isOwnOrganization,
  webhookAccount,
} from "@/lib/integrations/github-webhooks/accounts";

/**
 * Repository collaborator events only reveal an account; collaborator
 * access itself is not part of the snapshot yet, so removals change nothing.
 */
export async function collaboratorChanges(
  event: MemberEvent,
): Promise<MembershipChange[]> {
  if (event.action === "removed") {
    return [];
  }
  return [{ kind: "account", account: await webhookAccount(event.member) }];
}

export async function handleMemberEvent(event: MemberEvent): Promise<void> {
  if (!isOwnOrganization(event.repository.owner.login)) {
    return;
  }
  const changes = await collaboratorChanges(event);
  if (changes.length > 0) {
    await applyMembershipChanges("github", changes);
  }
}
