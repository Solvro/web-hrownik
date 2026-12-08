"use server";

import { and, eq, ne } from "drizzle-orm";
import { revalidatePath } from "next/cache";

import type { Transaction } from "@/db";
import { db } from "@/db";
import { externalAccount } from "@/db/schema/access";
import { projectRepository, teamRepository } from "@/db/schema/github";
import { member } from "@/db/schema/members";
import { team } from "@/db/schema/projects";
import { linkAccountToMember } from "@/lib/access/accounts";
import { recordAccessEvent } from "@/lib/access/audit";
import {
  commitWithAccessChanges,
  previewAccessChanges,
} from "@/lib/access/operations";
import type { AccessApprovals, AccessPreview } from "@/lib/access/operations";
import { acceptLoginRename } from "@/lib/access/providers/github-identity";
import { getCurrentMember } from "@/lib/current-member";
import { reattributeActivityForMember } from "@/lib/integrations/github-activity";
import { githubLoginEquals } from "@/lib/integrations/github-members";
import { getGithubUserDetails } from "@/lib/integrations/github-org";
import { requireOrgRepos } from "@/lib/integrations/github-repositories";
import { can, getMemberPermissions } from "@/lib/permissions";
import {
  accessApprovalsSchema,
  accessIdSchema,
  ignoreExternalAccountSchema,
} from "@/lib/schemas/access";
import type { IgnoreExternalAccountValues } from "@/lib/schemas/access";
import { githubLoginSchema } from "@/lib/schemas/github";

export async function linkRepoToProject(
  githubRepoFullName: string,
  projectId: string,
) {
  const currentMember = await getCurrentMember();
  if (currentMember === null) {
    throw new Error("Unauthorized");
  }
  const permissions = await getMemberPermissions(currentMember.id);
  if (!can(permissions, "projects", "write")) {
    throw new Error("Tylko zarząd może zarządzać repozytoriami.");
  }

  const existing = await db.query.projectRepository.findFirst({
    where: eq(projectRepository.githubRepoFullName, githubRepoFullName),
  });
  if (existing !== undefined) {
    throw new Error("Repozytorium jest już przypisane do projektu.");
  }

  const [orgRepo] = await requireOrgRepos([githubRepoFullName]);
  const githubRepoId = String(orgRepo.id);

  await db.insert(projectRepository).values({
    projectId,
    githubRepoFullName,
    githubRepoId,
  });

  revalidatePath("/settings/github");
  revalidatePath(`/settings/github/repositories`);
}

export async function linkRepoToProjectAndTeam(
  githubRepoFullName: string,
  projectId: string,
  teamId: string,
) {
  const currentMember = await getCurrentMember();
  if (currentMember === null) {
    throw new Error("Unauthorized");
  }
  const permissions = await getMemberPermissions(currentMember.id);
  if (!can(permissions, "projects", "write")) {
    throw new Error("Tylko zarząd może zarządzać repozytoriami.");
  }

  const existing = await db.query.projectRepository.findFirst({
    where: eq(projectRepository.githubRepoFullName, githubRepoFullName),
  });
  if (existing !== undefined) {
    throw new Error("Repozytorium jest już przypisane do projektu.");
  }

  const teamRow = await db.query.team.findFirst({
    where: eq(team.id, teamId),
  });
  if (teamRow === undefined) {
    throw new Error("Nie znaleziono zespołu.");
  }
  if (teamRow.projectId !== projectId) {
    throw new Error("Wybrany zespół nie należy do tego projektu.");
  }

  const [orgRepo] = await requireOrgRepos([githubRepoFullName]);
  const githubRepoId = String(orgRepo.id);

  await db.transaction(async (tx) => {
    const [created] = await tx
      .insert(projectRepository)
      .values({
        projectId,
        githubRepoFullName,
        githubRepoId,
      })
      .returning();

    await tx.insert(teamRepository).values({
      teamId,
      projectRepositoryId: created.id,
    });
  });

  revalidatePath("/settings/github");
  revalidatePath(`/settings/github/repositories`);
  revalidatePath(`/settings/github/project-repos`);
}

async function requireIntegrationsWrite() {
  const currentMember = await getCurrentMember();
  if (currentMember === null) {
    throw new Error("Unauthorized");
  }
  const permissions = await getMemberPermissions(currentMember.id);
  if (!can(permissions, "integrations", "write")) {
    throw new Error("Tylko zarząd może zarządzać integracjami.");
  }
  return permissions;
}

/**
 * Makes the member's profile login follow the linked GitHub account after a
 * rename on GitHub, and re-attributes activity to it. Changes no access.
 */
export async function acceptGithubLoginRename(accountId: string) {
  const permissions = await requireIntegrationsWrite();
  const { memberId } = await db.transaction(async (tx) => {
    const accepted = await acceptLoginRename(
      tx,
      accountId,
      permissions.memberId,
    );
    await reattributeActivityForMember(accepted.memberId, accepted.login, tx);
    return accepted;
  });
  revalidatePath("/settings/github");
  revalidatePath(`/members/${memberId}`);
  revalidatePath("/members");
}

export interface GithubAccountLookup {
  /** Ready for `previewAccountLink` / `commitAccountLink`. */
  newAccount: {
    provider: "github";
    externalId: string;
    handle: string;
    displayName: string | null;
  };
  avatarUrl: string;
  type: string;
  createdAt: Date;
  /** The member this account is already linked to, if any. */
  linkedMember: { id: string; fullName: string } | null;
}

/**
 * Resolves a login typed by the board so they can confirm who it is (avatar,
 * name, account age) before linking. Null when no such GitHub account exists.
 */
export async function lookupGithubAccountForLink(
  login: string,
): Promise<GithubAccountLookup | null> {
  await requireIntegrationsWrite();
  const user = await getGithubUserDetails(githubLoginSchema.parse(login));
  if (user === null) {
    return null;
  }
  const linked = await db
    .select({ id: member.id, fullName: member.fullName })
    .from(externalAccount)
    .innerJoin(member, eq(member.id, externalAccount.memberId))
    .where(
      and(
        eq(externalAccount.provider, "github"),
        eq(externalAccount.externalId, String(user.id)),
      ),
    );
  return {
    newAccount: {
      provider: "github",
      externalId: String(user.id),
      handle: user.login,
      displayName: user.name,
    },
    avatarUrl: user.avatarUrl,
    type: user.type,
    createdAt: user.createdAt,
    linkedMember: linked.at(0) ?? null,
  };
}

async function prepareContributorLink(login: string, memberId: string) {
  const permissions = await requireIntegrationsWrite();
  const parsedMemberId = accessIdSchema.parse(memberId);
  const user = await getGithubUserDetails(githubLoginSchema.parse(login));
  if (user === null) {
    throw new Error("Nie ma takiego konta na GitHubie.");
  }
  const mutate = async (tx: Transaction) => {
    const clash = await tx
      .select({ id: member.id })
      .from(member)
      .where(
        and(
          ne(member.id, parsedMemberId),
          githubLoginEquals(member.githubUsername, user.login),
        ),
      )
      .limit(1);
    if (clash.length > 0) {
      throw new Error("Ten login jest już zapisany u innego członka.");
    }
    await linkAccountToMember(
      tx,
      {
        newAccount: {
          provider: "github",
          externalId: String(user.id),
          handle: user.login,
          displayName: user.name,
        },
      },
      parsedMemberId,
      permissions.memberId,
    );
    await tx
      .update(member)
      .set({ githubUsername: user.login })
      .where(eq(member.id, parsedMemberId));
    await reattributeActivityForMember(parsedMemberId, user.login, tx);
  };
  return { permissions, mutate, memberIds: [parsedMemberId] };
}

/** Diff of linking a contributor's account to a member (login, link and activity). */
export async function previewContributorLink(
  login: string,
  memberId: string,
): Promise<AccessPreview> {
  const { permissions, mutate, memberIds } = await prepareContributorLink(
    login,
    memberId,
  );
  return previewAccessChanges(mutate, { memberIds, permissions });
}

/** Sets the member's GitHub login, links the account and re-attributes past activity. */
export async function commitContributorLink(
  login: string,
  memberId: string,
  approved: AccessApprovals,
) {
  const { permissions, mutate, memberIds } = await prepareContributorLink(
    login,
    memberId,
  );
  const { executions } = await commitWithAccessChanges(mutate, {
    memberIds,
    permissions,
    approved: accessApprovalsSchema.parse(approved),
    origin: "github.contributor-link",
  });
  revalidatePath("/settings/github", "layout");
  revalidatePath("/members");
  return { executions };
}

/** Marks a contributor outside the club (or a bot) as known, so it leaves the list. */
export async function ignoreGithubContributor(
  login: string,
  input: IgnoreExternalAccountValues,
) {
  const permissions = await requireIntegrationsWrite();
  const { reason } = ignoreExternalAccountSchema.parse(input);
  const user = await getGithubUserDetails(githubLoginSchema.parse(login));
  if (user === null) {
    throw new Error("Nie ma takiego konta na GitHubie.");
  }
  await db.transaction(async (tx) => {
    const existing = await tx.query.externalAccount.findFirst({
      where: and(
        eq(externalAccount.provider, "github"),
        eq(externalAccount.externalId, String(user.id)),
      ),
    });
    if (existing?.memberId != null) {
      throw new Error("To konto jest już powiązane z członkiem.");
    }
    const holder = await tx
      .select({ id: member.id })
      .from(member)
      .where(githubLoginEquals(member.githubUsername, user.login))
      .limit(1);
    if (holder.length > 0) {
      throw new Error(
        "Ten login jest zapisany w profilu członka. Powiąż konto z nim zamiast je ignorować.",
      );
    }
    const values = {
      handle: user.login,
      displayName: user.name,
      avatarUrl: user.avatarUrl,
      isBot: user.type === "Bot",
      disposition: "ignored" as const,
      ignoreReason: reason,
    };
    const [account] =
      existing === undefined
        ? await tx
            .insert(externalAccount)
            .values({
              provider: "github",
              externalId: String(user.id),
              ...values,
            })
            .returning()
        : await tx
            .update(externalAccount)
            .set(values)
            .where(eq(externalAccount.id, existing.id))
            .returning();
    await recordAccessEvent(tx, {
      provider: "github",
      action: "ignore",
      externalAccountId: account.id,
      subjectSnapshot: {
        memberName: null,
        account: {
          accountId: account.id,
          externalId: account.externalId,
          handle: account.handle,
          displayName: account.displayName,
        },
      },
      detail: reason,
      triggeredByMemberId: permissions.memberId,
    });
  });
  revalidatePath("/settings/github", "layout");
}
