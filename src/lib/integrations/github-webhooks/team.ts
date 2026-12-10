import type { TeamEvent } from "@octokit/webhooks-types";
import { and, eq } from "drizzle-orm";

import { db } from "@/db";
import { accessTarget, externalMembership } from "@/db/schema/access";
import { isOwnOrganization } from "@/lib/integrations/github-webhooks/accounts";

/** Keeps the target catalogue (names, parents, deleted teams) current between scans. */
export async function handleTeamEvent(event: TeamEvent): Promise<void> {
  if (!isOwnOrganization(event.organization.login)) {
    return;
  }
  const { team } = event;
  const externalId = String(team.id);
  const now = new Date();

  switch (event.action) {
    case "created":
    case "edited": {
      const values = {
        label: team.name,
        parentExternalId: team.parent == null ? null : String(team.parent.id),
        metadata: {
          slug: team.slug,
          nodeId: team.node_id,
          privacy: team.privacy === "secret" ? "secret" : "closed",
        },
        seenAt: now,
        deletedAt: null,
      };
      await db
        .insert(accessTarget)
        .values({
          provider: "github",
          kind: "github_team",
          externalId,
          manageable: true,
          ...values,
        })
        .onConflictDoUpdate({
          target: [
            accessTarget.provider,
            accessTarget.kind,
            accessTarget.externalId,
          ],
          set: values,
        });
      break;
    }
    case "deleted": {
      await db.transaction(async (tx) => {
        await tx
          .update(accessTarget)
          .set({ deletedAt: now })
          .where(
            and(
              eq(accessTarget.provider, "github"),
              eq(accessTarget.kind, "github_team"),
              eq(accessTarget.externalId, externalId),
            ),
          );
        await tx
          .delete(externalMembership)
          .where(
            and(
              eq(externalMembership.provider, "github"),
              eq(externalMembership.targetKind, "github_team"),
              eq(externalMembership.targetId, externalId),
            ),
          );
      });
      break;
    }
    case "added_to_repository":
    case "removed_from_repository": {
      // Repository permissions of teams come with the team-repo sync.
      break;
    }
  }
}
