import type { TeamEvent } from "@octokit/webhooks-types";
import { and, eq } from "drizzle-orm";

import { db } from "@/db";
import { accessTarget, externalMembership } from "@/db/schema/access";
import { githubTeamRepoPermission } from "@/db/schema/github";
import { isScannedRepoTeam } from "@/lib/access/providers/github";
import type { RepoPermission } from "@/lib/integrations/github-org";
import { statedPermission } from "@/lib/integrations/github-permissions";
import { isOwnOrganization } from "@/lib/integrations/github-webhooks/accounts";

/**
 * Only the payload's permission flags say what the team may do; without them
 * the next scan records it.
 */
async function storeRepoPermission(
  teamId: string,
  repository:
    | (NonNullable<TeamEvent["repository"]> & {
        permissions?: Partial<Record<RepoPermission, boolean>>;
        role_name?: string;
      })
    | undefined,
): Promise<void> {
  if (repository?.permissions === undefined) {
    return;
  }
  const permission = statedPermission(
    repository.permissions,
    repository.role_name,
  );
  if (permission === null || !(await isScannedRepoTeam(teamId))) {
    return;
  }
  const values = { permission, seenAt: new Date() };
  await db
    .insert(githubTeamRepoPermission)
    .values({ teamId, repoId: String(repository.id), ...values })
    .onConflictDoUpdate({
      target: [
        githubTeamRepoPermission.teamId,
        githubTeamRepoPermission.repoId,
      ],
      set: values,
    });
}

/** Keeps the target catalogue (names, parents, deleted teams) and repository permissions current between scans. */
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
      // A changed repository permission arrives as `edited`.
      if (event.action === "edited") {
        await storeRepoPermission(externalId, event.repository);
      }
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
    case "added_to_repository": {
      await storeRepoPermission(externalId, event.repository);
      break;
    }
    case "removed_from_repository": {
      if (event.repository !== undefined) {
        await db
          .delete(githubTeamRepoPermission)
          .where(
            and(
              eq(githubTeamRepoPermission.teamId, externalId),
              eq(githubTeamRepoPermission.repoId, String(event.repository.id)),
            ),
          );
      }
      break;
    }
  }
}
