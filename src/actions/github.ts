"use server";

import { and, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { after } from "next/server";
import * as z from "zod";

import type { Transaction } from "@/db";
import { db } from "@/db";
import {
  accessLinkRequest,
  accessRule,
  accessTarget,
  externalAccount,
} from "@/db/schema/access";
import {
  githubLegacyTeamSlug,
  projectRepository,
  teamRepository,
} from "@/db/schema/github";
import { member } from "@/db/schema/members";
import { project, team as projectTeam, team } from "@/db/schema/projects";
import { recordAccessEvent } from "@/lib/access/audit";
import {
  missingProjectTeams,
  planProjectTeams,
  toTeamSlug,
} from "@/lib/access/github-conventions";
import { loadLegacyTeamSlugs } from "@/lib/access/github-legacy-slugs";
import { linkGithubAccountToMember } from "@/lib/access/github-self-link";
import {
  commitWithAccessChanges,
  previewAccessChanges,
} from "@/lib/access/operations";
import type { AccessApprovals, AccessPreview } from "@/lib/access/operations";
import { insertAccessRule } from "@/lib/access/rules";
import { getCurrentMember } from "@/lib/current-member";
import { syncRepositories } from "@/lib/integrations/github-activity";
import { githubLoginEquals } from "@/lib/integrations/github-members";
import type { OrgTeam } from "@/lib/integrations/github-org";
import {
  createOrgTeam,
  getGithubUserDetails,
  listOrgTeams,
} from "@/lib/integrations/github-org";
import {
  assertRepositoriesUnlinked,
  requireOrgRepos,
} from "@/lib/integrations/github-repositories";
import { OperationError } from "@/lib/operation-error";
import { can, getMemberPermissions } from "@/lib/permissions";
import {
  assertCanLinkAccounts,
  assertNotHigherMember,
  withRoleHierarchy,
} from "@/lib/roles/hierarchy";
import {
  accessApprovalsSchema,
  accessIdSchema,
  ignoreExternalAccountSchema,
} from "@/lib/schemas/access";
import type { IgnoreExternalAccountValues } from "@/lib/schemas/access";
import { githubLoginSchema } from "@/lib/schemas/github";

const REQUEST_DECIDED_MESSAGE = "Ta prośba została już rozpatrzona.";

/** Fetches the past activity of a just linked repository, like the project form. */
function backfillAfterResponse(githubRepoId: string) {
  after(async () => {
    try {
      const repos = await db.query.projectRepository.findMany({
        where: eq(projectRepository.githubRepoId, githubRepoId),
      });
      await syncRepositories(repos);
    } catch (error) {
      // The link is saved; „Synchronizuj aktywność” on the project retries.
      console.warn("[github] activity backfill failed:", error);
    }
  });
}

export async function linkRepoToProject(
  githubRepoId: string,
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

  const [orgRepo] = await requireOrgRepos([githubRepoId]);
  await assertRepositoriesUnlinked([orgRepo]);

  await db.insert(projectRepository).values({
    projectId,
    githubRepoFullName: orgRepo.fullName,
    githubRepoId,
  });
  backfillAfterResponse(githubRepoId);

  revalidatePath("/settings/github");
  revalidatePath(`/settings/github/repositories`);
}

async function prepareLinkRepoToProjectAndTeam(
  githubRepoId: string,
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

  const teamRow = await db.query.team.findFirst({
    where: eq(team.id, teamId),
  });
  if (teamRow === undefined) {
    throw new Error("Nie znaleziono zespołu.");
  }
  if (teamRow.projectId !== projectId) {
    throw new Error("Wybrany zespół nie należy do tego projektu.");
  }

  const [orgRepo] = await requireOrgRepos([githubRepoId]);
  await assertRepositoriesUnlinked([orgRepo]);

  const mutate = async (tx: Transaction) => {
    const [created] = await tx
      .insert(projectRepository)
      .values({
        projectId,
        githubRepoFullName: orgRepo.fullName,
        githubRepoId,
      })
      .returning();

    await tx.insert(teamRepository).values({
      teamId,
      projectRepositoryId: created.id,
    });
  };
  return { permissions, mutate };
}

/** GitHub repository permissions linking the repository to a team would set. */
export async function previewLinkRepoToProjectAndTeam(
  githubRepoId: string,
  projectId: string,
  teamId: string,
): Promise<AccessPreview> {
  const { permissions, mutate } = await prepareLinkRepoToProjectAndTeam(
    githubRepoId,
    projectId,
    teamId,
  );
  return previewAccessChanges(mutate, { memberIds: [], permissions });
}

export async function linkRepoToProjectAndTeam(
  githubRepoId: string,
  projectId: string,
  teamId: string,
  approved: AccessApprovals = {},
) {
  const { permissions, mutate } = await prepareLinkRepoToProjectAndTeam(
    githubRepoId,
    projectId,
    teamId,
  );
  const { executions } = await commitWithAccessChanges(mutate, {
    memberIds: [],
    permissions,
    approved: accessApprovalsSchema.parse(approved),
    origin: "repository.link",
  });
  backfillAfterResponse(githubRepoId);

  revalidatePath("/settings/github");
  revalidatePath(`/settings/github/repositories`);
  revalidatePath(`/settings/github/project-repos`);
  return { executions };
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
    throw new OperationError("not_found", "Nie ma takiego konta na GitHubie.");
  }
  const mutate = async (tx: Transaction) => {
    await assertCanLinkAccounts(tx, permissions.memberId, parsedMemberId);
    await linkGithubAccountToMember(tx, {
      memberId: parsedMemberId,
      account: {
        externalId: String(user.id),
        handle: user.login,
        displayName: user.name,
      },
      actorMemberId: permissions.memberId,
      linkSource: "manual",
    });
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

async function prepareLinkRequestApproval(requestId: string) {
  const permissions = await requireIntegrationsWrite();
  const parsedId = accessIdSchema.parse(requestId);
  const request = await db.query.accessLinkRequest.findFirst({
    where: and(
      eq(accessLinkRequest.id, parsedId),
      eq(accessLinkRequest.status, "pending"),
    ),
  });
  if (request?.handle == null) {
    throw new OperationError("conflict", REQUEST_DECIDED_MESSAGE);
  }
  const { memberId, externalId, handle, displayName } = request;
  const mutate = async (tx: Transaction) => {
    // Rank is enough here: the member proved the account is theirs by signing in.
    await assertNotHigherMember(tx, permissions.memberId, memberId);
    // Claim the request first: a second decision finds it already closed.
    const claimed = await tx
      .update(accessLinkRequest)
      .set({
        status: "approved",
        decidedByMemberId: permissions.memberId,
        decidedAt: new Date(),
      })
      .where(
        and(
          eq(accessLinkRequest.id, parsedId),
          eq(accessLinkRequest.status, "pending"),
        ),
      )
      .returning({ id: accessLinkRequest.id });
    if (claimed.length === 0) {
      throw new OperationError("conflict", REQUEST_DECIDED_MESSAGE);
    }
    await linkGithubAccountToMember(tx, {
      memberId,
      account: { externalId, handle, displayName },
      actorMemberId: permissions.memberId,
      linkSource: "oauth",
    });
  };
  return { permissions, mutate, memberIds: [memberId] };
}

/** Diff of approving a member's account swap: old account's cleanup and the new account's grants. */
export async function previewLinkRequestApproval(
  requestId: string,
): Promise<AccessPreview> {
  const { permissions, mutate, memberIds } =
    await prepareLinkRequestApproval(requestId);
  return previewAccessChanges(mutate, { memberIds, permissions });
}

export async function commitLinkRequestApproval(
  requestId: string,
  approved: AccessApprovals,
) {
  const { permissions, mutate, memberIds } =
    await prepareLinkRequestApproval(requestId);
  const { executions } = await commitWithAccessChanges(mutate, {
    memberIds,
    permissions,
    approved: accessApprovalsSchema.parse(approved),
    origin: "github.link-request",
  });
  revalidatePath("/settings/github", "layout");
  revalidatePath("/members");
  return { executions };
}

export async function rejectLinkRequest(requestId: string) {
  const permissions = await requireIntegrationsWrite();
  const parsedId = accessIdSchema.parse(requestId);
  await withRoleHierarchy(permissions.memberId, async (tx) => {
    const pending = and(
      eq(accessLinkRequest.id, parsedId),
      eq(accessLinkRequest.status, "pending"),
    );
    const request = await tx.query.accessLinkRequest.findFirst({
      where: pending,
    });
    if (request === undefined) {
      throw new OperationError("conflict", REQUEST_DECIDED_MESSAGE);
    }
    await assertNotHigherMember(tx, permissions.memberId, request.memberId);
    await tx
      .update(accessLinkRequest)
      .set({
        status: "rejected",
        decidedByMemberId: permissions.memberId,
        decidedAt: new Date(),
      })
      .where(pending);
  });
  revalidatePath("/settings/github", "layout");
  revalidatePath("/members");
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

/** Keeps the target catalogue in step with a team created from HRownik. */
async function recordTeam(created: OrgTeam, actorMemberId: string) {
  const values = {
    label: created.name,
    parentExternalId:
      created.parentId === null ? null : String(created.parentId),
    metadata: {
      slug: created.slug,
      nodeId: created.nodeId,
      privacy: created.privacy,
    },
    seenAt: new Date(),
    deletedAt: null,
  };
  await db.transaction(async (tx) => {
    await tx
      .insert(accessTarget)
      .values({
        provider: "github",
        kind: "github_team",
        externalId: String(created.id),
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
    await recordAccessEvent(tx, {
      provider: "github",
      action: "create_team",
      targetKind: "github_team",
      targetId: String(created.id),
      subjectSnapshot: { memberName: null, account: null },
      detail: created.name,
      triggeredByMemberId: actorMemberId,
    });
  });
}

/** Creates a team in the GitHub organization, optionally under a parent team. */
export async function createGithubTeam(input: {
  name: string;
  parentId: string | null;
}) {
  const permissions = await requireIntegrationsWrite();
  const name = z
    .string()
    .trim()
    .min(1, "Podaj nazwę zespołu")
    .max(100)
    .parse(input.name);
  const parentId = z
    .string()
    .trim()
    .regex(/^\d+$/, "Wybierz zespół nadrzędny z listy")
    .nullable()
    .transform((value) => (value === null ? null : Number(value)))
    .parse(input.parentId === "" ? null : input.parentId);
  const created = await createOrgTeam({
    name,
    parentTeamId: parentId ?? undefined,
    privacy: "closed",
  });
  await recordTeam(created, permissions.memberId);
  revalidatePath("/settings/github/teams");
}

/**
 * Creates the conventional teams (`<slug>`, `<slug>-<team>`, `<slug>-leads`)
 * of a project that don't exist yet, parents first.
 */
export async function createMissingProjectTeams(projectId: string) {
  const permissions = await requireIntegrationsWrite();
  const projectRow = await db.query.project.findFirst({
    where: eq(project.id, accessIdSchema.parse(projectId)),
  });
  if (projectRow === undefined) {
    throw new Error("Nie znaleziono projektu.");
  }
  const teams = await db.query.team.findMany({
    where: eq(projectTeam.projectId, projectRow.id),
  });
  const live = await listOrgTeams();
  const missing = missingProjectTeams(
    planProjectTeams(projectRow, teams),
    live.map(({ slug }) => slug),
  );
  const ids = new Map(live.map((row) => [row.slug, row.id]));
  for (const plan of missing) {
    const parentId =
      plan.parentName === null ? undefined : ids.get(plan.parentName);
    const created = await createOrgTeam({
      name: plan.name,
      parentTeamId: parentId,
      privacy: "closed",
    });
    ids.set(created.slug, created.id);
    await recordTeam(created, permissions.memberId);
  }
  revalidatePath("/settings/github/teams");
}

/**
 * Creates the GitHub team conventionally named after one HRownik team (and
 * the project's parent team when missing) and returns it, so the caller can
 * map it with a rule through the usual confirmed flow. An existing team of
 * that name is reused.
 */
export async function createConventionTeam(
  teamId: string,
): Promise<{ id: string; label: string }> {
  const permissions = await requireIntegrationsWrite();
  const teamRow = await db.query.team.findFirst({
    where: eq(projectTeam.id, accessIdSchema.parse(teamId)),
    with: { project: true },
  });
  if (teamRow === undefined) {
    throw new Error("Nie znaleziono zespołu.");
  }
  const siblings = await db.query.team.findMany({
    where: eq(projectTeam.projectId, teamRow.projectId),
  });
  const ownSlug = toTeamSlug(teamRow.name);
  if (
    siblings.some(
      (row) => row.id !== teamRow.id && toTeamSlug(row.name) === ownSlug,
    )
  ) {
    throw new Error(
      "Inny zespół tego projektu ma tę samą nazwę po przekształceniu na adres GitHuba. Zmień nazwę zespołu.",
    );
  }
  const plan = planProjectTeams(teamRow.project, [teamRow]).filter(
    ({ kind }) => kind !== "leads",
  );
  const live = await listOrgTeams();
  const ids = new Map(live.map((row) => [row.slug, row]));
  for (const item of plan) {
    const slug = toTeamSlug(item.name);
    if (ids.has(slug)) {
      continue;
    }
    const created = await createOrgTeam({
      name: item.name,
      parentTeamId:
        item.parentName === null ? undefined : ids.get(item.parentName)?.id,
      privacy: "closed",
    });
    ids.set(created.slug, created);
    await recordTeam(created, permissions.memberId);
  }
  const expected = plan.find(({ teamId: id }) => id === teamRow.id);
  const found =
    expected === undefined ? undefined : ids.get(toTeamSlug(expected.name));
  if (found === undefined) {
    throw new Error("Nie udało się utworzyć zespołu na GitHubie.");
  }
  revalidatePath("/settings/github/teams");
  return { id: String(found.id), label: found.name };
}

async function prepareAcceptLegacyTeamSlug(legacyId: string) {
  const permissions = await requireIntegrationsWrite();
  const id = accessIdSchema.parse(legacyId);
  const pending = await loadLegacyTeamSlugs();
  const legacy = pending.find((row) => row.id === id);
  if (legacy === undefined) {
    throw new Error("Nie znaleziono proponowanego mapowania.");
  }
  if (legacy.target === null) {
    throw new Error("Nie znaleziono zespołu na GitHubie.");
  }
  const { target } = legacy;
  const mutate = async (tx: Transaction) => {
    const existing = await tx
      .select({ id: accessRule.id })
      .from(accessRule)
      .where(
        and(
          eq(accessRule.provider, "github"),
          eq(accessRule.subjectType, legacy.subjectType),
          eq(accessRule.subjectId, legacy.subjectId),
          eq(accessRule.targetKind, "github_team"),
          eq(accessRule.targetId, target.externalId),
        ),
      )
      .limit(1);
    if (existing.length === 0) {
      await insertAccessRule(
        tx,
        {
          provider: "github",
          subjectType: legacy.subjectType,
          subjectId: legacy.subjectId,
          statuses: null,
          targetKind: "github_team",
          targetId: target.externalId,
          targetLabel: target.label,
          accessLevel: "member",
        },
        permissions.memberId,
      );
    }
    await tx
      .delete(githubLegacyTeamSlug)
      .where(eq(githubLegacyTeamSlug.id, legacy.id));
  };
  return { permissions, mutate };
}

/** Access changes that mapping a legacy team slug to its GitHub team would cause. */
export async function previewAcceptLegacyTeamSlug(
  legacyId: string,
): Promise<AccessPreview> {
  const { permissions, mutate } = await prepareAcceptLegacyTeamSlug(legacyId);
  return previewAccessChanges(mutate, { memberIds: "all", permissions });
}

/** Turns a legacy team slug into a mapping rule and forgets the slug. */
export async function acceptLegacyTeamSlug(
  legacyId: string,
  approved: AccessApprovals = {},
) {
  const { permissions, mutate } = await prepareAcceptLegacyTeamSlug(legacyId);
  const { executions } = await commitWithAccessChanges(mutate, {
    memberIds: "all",
    permissions,
    approved: accessApprovalsSchema.parse(approved),
    origin: "rule.create",
  });
  revalidatePath("/", "layout");
  return { executions };
}

/** Forgets a legacy team slug without mapping it. */
export async function discardLegacyTeamSlug(legacyId: string) {
  await requireIntegrationsWrite();
  await db
    .delete(githubLegacyTeamSlug)
    .where(eq(githubLegacyTeamSlug.id, accessIdSchema.parse(legacyId)));
  revalidatePath("/settings/github/teams");
}
