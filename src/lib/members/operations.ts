import { and, asc, eq, inArray, isNull } from "drizzle-orm";

import type { Transaction } from "@/db";
import { db } from "@/db";
import { externalAccount } from "@/db/schema/access";
import { member, memberEmail } from "@/db/schema/members";
import { roleAssignment } from "@/db/schema/roles";
import { linkAccountToMember } from "@/lib/access/accounts";
import { requireLinkableDiscordAccount } from "@/lib/access/discord-lookup";
import type { PreparedChange } from "@/lib/access/prepared-change";
import { resolveGithubAccount } from "@/lib/access/providers/github-identity";
import { recordGithubLoginCheck } from "@/lib/access/providers/github-missing-logins";
import type { Actor } from "@/lib/actor";
import { assertActorCan } from "@/lib/actor";
import { toOptionalFormDate } from "@/lib/form-dates";
import { isGithubConfigured } from "@/lib/integrations/github";
import { runOnboardingAutomations } from "@/lib/onboarding";
import { OperationError } from "@/lib/operation-error";
import { can, canEditOwnProfile } from "@/lib/permissions";
import {
  assertCanLinkAccounts,
  assertCouldHandOutRolesOf,
  assertNotHigherMember,
  computeAuthority,
  isHigherMember,
  isUpcomingTerm,
  snapshot,
} from "@/lib/roles/hierarchy";
import {
  SIGN_IN_DENIED,
  STALE_FORM_MESSAGE,
  UPCOMING_TERM_DENIED,
  higherBulkMembersDenied,
} from "@/lib/roles/messages";
import type {
  MemberBulkStatusInput,
  MemberFormValues,
} from "@/lib/schemas/members";
import {
  activeRoleKey,
  memberBulkStatusSchema,
  memberFormSchema,
  memberSelfEditSchema,
} from "@/lib/schemas/members";
import { emptyToNull } from "@/lib/utils";

import type { NewMemberRoleAssignment } from "./create-member";
import { createMemberRecord } from "./create-member";
import { assertDiscordHintEditable } from "./discord-hint";
import { resolveMemberRoleAssignments } from "./role-assignments";
import { deleteMemberRecord, updateMemberRecord } from "./update-member";

type MemberRow = typeof member.$inferSelect;

function assertCanWriteMembers(actor: Actor, deniedMessage: string) {
  assertActorCan(actor, "members", "write", deniedMessage);
}

async function requireMember(
  executor: typeof db | Transaction,
  memberId: string,
): Promise<MemberRow> {
  const row = await executor.query.member.findFirst({
    where: eq(member.id, memberId),
  });
  if (row === undefined) {
    throw new OperationError("not_found", "Nie znaleziono członka.");
  }
  return row;
}

async function roleDefinitionsWithoutSection(
  memberId: string,
): Promise<Map<string, number>> {
  const rows = await db.query.roleAssignment.findMany({
    columns: { roleDefinitionId: true },
    where: and(
      eq(roleAssignment.memberId, memberId),
      isNull(roleAssignment.sectionId),
    ),
  });
  const counts = new Map<string, number>();
  for (const { roleDefinitionId } of rows) {
    counts.set(roleDefinitionId, (counts.get(roleDefinitionId) ?? 0) + 1);
  }
  return counts;
}

function activeRoleKeys(
  rows: readonly Pick<
    NewMemberRoleAssignment,
    "roleDefinitionId" | "boardTermId" | "sectionId" | "endedAt"
  >[],
): string[] {
  return rows.flatMap((row) => {
    const key = activeRoleKey({
      roleDefinitionId: row.roleDefinitionId,
      boardTermId: row.boardTermId ?? undefined,
      sectionId: row.sectionId ?? undefined,
      endedAt: row.endedAt == null ? undefined : "ended",
    });
    return key === null ? [] : [key];
  });
}

/**
 * The same active role twice is a mistake. Duplicates a member already has
 * (older data) don't block saving the rest of the form.
 */
function assertNoNewRepeatedRole(
  rows: readonly NewMemberRoleAssignment[],
  alreadyRepeated: ReadonlySet<string> = new Set(),
) {
  const seen = new Set<string>();
  for (const key of activeRoleKeys(rows)) {
    if (seen.has(key) && !alreadyRepeated.has(key)) {
      throw new OperationError(
        "invalid",
        "Ta sama rola występuje dwa razy.",
        "roleAssignments",
      );
    }
    seen.add(key);
  }
}

async function repeatedRolesOf(memberId: string): Promise<Set<string>> {
  const keys = activeRoleKeys(
    await db.query.roleAssignment.findMany({
      where: eq(roleAssignment.memberId, memberId),
    }),
  );
  return new Set(keys.filter((key, index) => keys.indexOf(key) !== index));
}

/** The set of login addresses, in a comparable form. */
function loginsOf(emails: readonly { email: string; kind: string }[]): string {
  return JSON.stringify(
    emails
      .filter(({ kind }) => kind === "login")
      .map(({ email }) => email.toLowerCase())
      .toSorted(),
  );
}

/**
 * Whoever signs in with a member's login e-mail or student index becomes that
 * member (see `getCurrentMember`); the GitHub login and Discord name decide
 * whose accounts get the member's access. Changing someone else's is limited
 * like handing out roles, and a key can't change its own owner's either: it must
 * not be a way into a higher account or into its owner's session.
 */
async function assertCanChangeSignIn(
  tx: Transaction,
  actor: Actor,
  current: MemberRow,
  values: Partial<MemberFormValues>,
) {
  const { memberId: actorId } = actor.permissions;
  // In the app people manage their own sign-in data.
  if (actor.source === "ui" && actorId === current.id) {
    return;
  }
  const changesIndex =
    values.studentIndex !== undefined &&
    emptyToNull(values.studentIndex) !== current.studentIndex;
  // Without a linked account the login decides whose GitHub gets their access.
  const changesGithub =
    values.githubUsername !== undefined &&
    emptyToNull(values.githubUsername) !== current.githubUsername;
  // A Discord scan links the account named here without asking.
  const changesDiscord =
    values.discordHandleHint !== undefined &&
    emptyToNull(values.discordHandleHint) !== current.discordHandleHint;
  const changesLogin =
    values.emails !== undefined &&
    loginsOf(values.emails) !==
      loginsOf(
        await tx.query.memberEmail.findMany({
          where: eq(memberEmail.memberId, current.id),
        }),
      );
  if (!changesIndex && !changesLogin && !changesGithub && !changesDiscord) {
    return;
  }
  // A leaked key must not become its owner's session or GitHub access either.
  if (
    actorId === current.id &&
    (changesIndex || changesLogin || changesGithub)
  ) {
    throw new OperationError(
      "forbidden",
      "Własnych adresów do logowania, numeru indeksu ani loginu GitHub nie zmienisz kluczem API. Zrób to w aplikacji.",
      changesLogin
        ? "emails"
        : changesIndex
          ? "studentIndex"
          : "githubUsername",
    );
  }
  if (actorId === current.id) {
    return;
  }
  const field = changesLogin
    ? "emails"
    : changesIndex
      ? "studentIndex"
      : changesGithub
        ? "githubUsername"
        : "discordHandleHint";
  assertCouldHandOutRolesOf(
    await snapshot(tx),
    actorId,
    current.id,
    SIGN_IN_DENIED,
    field,
  );
}

/**
 * Only the top level decides the next board. The hierarchy guard sees who
 * holds which role, not dates, so the form's dates in such rows are checked
 * here.
 */
async function assertUpcomingTermDatesKept(
  tx: Transaction,
  actor: Actor,
  memberId: string,
  next: readonly NewMemberRoleAssignment[],
) {
  const state = await snapshot(tx);
  if (computeAuthority(state, actor.permissions.memberId).isTop) {
    return;
  }
  const now = new Date();
  const datesInUpcomingTerms = (
    rows: readonly Pick<
      NewMemberRoleAssignment,
      "roleDefinitionId" | "boardTermId" | "startedAt" | "endedAt"
    >[],
  ) =>
    rows
      .filter(
        (row) =>
          row.boardTermId != null &&
          row.endedAt == null &&
          isUpcomingTerm(state, row.boardTermId, now),
      )
      .map((row) =>
        JSON.stringify([
          row.roleDefinitionId,
          row.boardTermId,
          toOptionalFormDate(row.startedAt ?? null),
        ]),
      )
      .toSorted();
  const before = datesInUpcomingTerms(
    await tx.query.roleAssignment.findMany({
      where: eq(roleAssignment.memberId, memberId),
    }),
  );
  if (JSON.stringify(before) !== JSON.stringify(datesInUpcomingTerms(next))) {
    throw new OperationError("forbidden", UPCOMING_TERM_DENIED);
  }
}

export interface PreparedCreateMember {
  change: PreparedChange<MemberRow>;
  /** Side effects outside the mutation, once the member is saved. */
  afterCommit: () => Promise<void>;
}

export async function prepareCreateMember(
  actor: Actor,
  input: MemberFormValues,
): Promise<PreparedCreateMember> {
  assertCanWriteMembers(actor, "Tylko zarząd może dodawać nowych członków.");
  const values = memberFormSchema.parse(input);
  const roleAssignments = await resolveMemberRoleAssignments(
    db,
    values.roleAssignments,
  );
  assertNoNewRepeatedRole(roleAssignments);
  // Resolved up front: the mutation runs in a transaction (twice, for the preview).
  const { account: githubAccount, unavailable: githubUnavailable } =
    await resolveGithubAccount(values.githubUsername ?? null);
  const discordAccountId = emptyToNull(values.discordAccountId);
  if (discordAccountId !== null) {
    assertActorCan(
      actor,
      "integrations",
      "write",
      "Tylko zarząd może powiązać konto na Discordzie.",
    );
  }
  const mutate = async (tx: Transaction) => {
    const created = await createMemberRecord(tx, {
      githubAccount,
      values: {
        fullName: values.fullName,
        parentId: emptyToNull(values.parentId),
        githubUsername: emptyToNull(values.githubUsername),
        discordHandleHint: emptyToNull(values.discordHandleHint),
        facebookUrl: emptyToNull(values.facebookUrl),
        linkedinUrl: emptyToNull(values.linkedinUrl),
        instagramUrl: emptyToNull(values.instagramUrl),
        websiteUrl: emptyToNull(values.websiteUrl),
        photoUrl: emptyToNull(values.photoUrl),
        studentIndex: emptyToNull(values.studentIndex),
        studyDepartment: emptyToNull(values.studyDepartment),
        studyField: emptyToNull(values.studyField),
        studyYear: emptyToNull(values.studyYear),
        bio: emptyToNull(values.bio),
        status: values.status,
        showOnWebsite: values.showOnWebsite ?? false,
      },
      hrNotes: emptyToNull(values.hrNotes),
      emails: values.emails,
      roleAssignments,
    });
    if (discordAccountId !== null) {
      await requireLinkableDiscordAccount(
        tx,
        discordAccountId,
        values.discordHandleHint ?? "",
      );
      await assertCanLinkAccounts(tx, actor.permissions.memberId, created.id);
      await linkAccountToMember(
        tx,
        { accountId: discordAccountId },
        created.id,
        actor.permissions.memberId,
      );
    }
    return created;
  };
  return {
    change: {
      actor,
      origin: "member.create",
      mutate,
      createdMemberIds: (created) => [created.id],
      notes: githubUnavailable
        ? [
            "Nie udało się sprawdzić konta GitHub, więc nie wyślemy jeszcze zaproszenia.",
          ]
        : [],
    },
    afterCommit: async () => {
      const githubLogin = emptyToNull(values.githubUsername);
      // Without GitHub configured nothing was asked, so "no account" means nothing.
      if (githubLogin !== null && !githubUnavailable && isGithubConfigured()) {
        // Keeps the "login doesn't exist" mark fresh until the next full scan.
        try {
          await recordGithubLoginCheck(db, githubLogin, githubAccount !== null);
        } catch (error) {
          console.warn("Could not record the GitHub login check", error);
        }
      }
      await runOnboardingAutomations();
    },
  };
}

/** Changes only the given fields; `roleAssignments` and `emails` replace the whole list. */
export async function prepareUpdateMember(
  actor: Actor,
  memberId: string,
  input: Partial<MemberFormValues>,
): Promise<PreparedChange<MemberRow>> {
  const fullAccess = can(actor.permissions, "members", "write");
  const isSelf = canEditOwnProfile(actor.permissions, memberId);
  if (!fullAccess && !isSelf) {
    throw new OperationError(
      "forbidden",
      "Brak uprawnień do edycji tego profilu.",
    );
  }

  // Refused again inside the transaction; asked first so that a higher person
  // gets this answer rather than one about a single field.
  await db.transaction(async (tx) =>
    assertNotHigherMember(tx, actor.permissions.memberId, memberId),
  );

  // Self edits validate only the fields a member can touch, so stale hidden
  // board values cannot block saving. The Discord and GitHub fields stay in so
  // that the explicit refusals below still explain why a change is rejected;
  // the mutation itself ignores every board-only field.
  const values: Partial<MemberFormValues> = fullAccess
    ? memberFormSchema.partial().parse(input)
    : memberSelfEditSchema
        .extend({
          discordHandleHint: memberFormSchema.shape.discordHandleHint,
          githubUsername: memberFormSchema.shape.githubUsername,
        })
        .partial()
        .parse(input);
  if (values.parentId !== undefined && values.parentId === memberId) {
    throw new OperationError(
      "invalid",
      "Członek nie może być swoim własnym rodzicem.",
    );
  }
  if (values.discordHandleHint !== undefined) {
    const current = await db.query.member.findFirst({
      columns: { discordHandleHint: true },
      where: eq(member.id, memberId),
    });
    assertDiscordHintEditable({
      actorMemberId: actor.permissions.memberId,
      memberId,
      current: current?.discordHandleHint ?? null,
      next: emptyToNull(values.discordHandleHint),
    });
  }
  if (!fullAccess && values.githubUsername !== undefined) {
    // The login follows the linked account; only the board may change it.
    const current = await db.query.member.findFirst({
      columns: { githubUsername: true },
      where: eq(member.id, memberId),
    });
    if (
      emptyToNull(values.githubUsername) !== (current?.githubUsername ?? null)
    ) {
      throw new OperationError(
        "forbidden",
        "Loginu GitHub nie zmienisz ręcznie. Połącz konto GitHub na swoim profilu, a login uzupełni się sam.",
      );
    }
  }
  if (fullAccess && values.githubUsername !== undefined) {
    const next = emptyToNull(values.githubUsername);
    const linked = await db.query.externalAccount.findFirst({
      columns: { handle: true },
      where: and(
        eq(externalAccount.provider, "github"),
        eq(externalAccount.memberId, memberId),
      ),
    });
    if (
      linked !== undefined &&
      (linked.handle ?? "").toLowerCase() !== (next ?? "").trim().toLowerCase()
    ) {
      throw new OperationError(
        "conflict",
        "To zmiana konta GitHub. Powiąż konto po loginie na stronie GitHub w ustawieniach HRownika, żeby zobaczyć zmiany dostępów.",
      );
    }
  }
  // fullName, status, bio, HR notes, emails and roles are board-only;
  // everything else (socials + study data) is self-editable per FEATURES.md.
  const roleAssignments =
    fullAccess && values.roleAssignments !== undefined
      ? await resolveMemberRoleAssignments(
          db,
          values.roleAssignments,
          await roleDefinitionsWithoutSection(memberId),
        )
      : undefined;
  if (roleAssignments !== undefined) {
    assertNoNewRepeatedRole(roleAssignments, await repeatedRolesOf(memberId));
  }
  return {
    actor,
    origin: "member.update",
    memberIds: [memberId],
    mutate: async (tx) => {
      await assertNotHigherMember(tx, actor.permissions.memberId, memberId);
      const current = await requireMember(tx, memberId);
      // The form saves every field, so it must not undo a change made since
      // it was opened, e.g. a status set through the API.
      if (
        values.loadedUpdatedAt !== undefined &&
        values.loadedUpdatedAt !== current.updatedAt.toISOString()
      ) {
        throw new OperationError("conflict", STALE_FORM_MESSAGE);
      }
      await assertCanChangeSignIn(tx, actor, current, values);
      if (roleAssignments !== undefined) {
        await assertUpcomingTermDatesKept(tx, actor, memberId, roleAssignments);
      }
      await updateMemberRecord(tx, {
        memberId,
        values,
        fullAccess,
        roleAssignments,
      });
      return requireMember(tx, memberId);
    },
  };
}

export interface BulkStatusResult {
  changedIds: string[];
  /** Selected people who already had the status. */
  unchanged: number;
}

/**
 * The status of several people at once, under the rules of the single edit.
 * Everyone changes or nobody does.
 */
export function prepareBulkMemberStatus(
  actor: Actor,
  input: MemberBulkStatusInput,
): PreparedChange<BulkStatusResult> {
  assertCanWriteMembers(
    actor,
    "Tylko zarząd może zmieniać status wielu osób naraz.",
  );
  const { memberIds, status } = memberBulkStatusSchema.parse(input);
  return {
    actor,
    origin: "member.bulk-status",
    memberIds,
    mutate: async (tx) => {
      // Accounts before profiles, the lock order of scans and the single edit.
      await tx
        .select({ id: externalAccount.id })
        .from(externalAccount)
        .where(
          and(
            inArray(externalAccount.memberId, memberIds),
            eq(externalAccount.provider, "github"),
          ),
        )
        .orderBy(asc(externalAccount.id))
        .for("update");
      const rows = await tx
        .select({
          id: member.id,
          fullName: member.fullName,
          status: member.status,
        })
        .from(member)
        .where(inArray(member.id, memberIds))
        .orderBy(asc(member.fullName));
      if (rows.length !== memberIds.length) {
        throw new OperationError(
          "not_found",
          "Nie znaleziono części zaznaczonych osób. Odśwież stronę i zaznacz je ponownie.",
        );
      }
      const state = await snapshot(tx);
      const higher = rows.filter((row) =>
        isHigherMember(state, actor.permissions.memberId, row.id),
      );
      if (higher.length > 0) {
        throw new OperationError(
          "forbidden",
          higherBulkMembersDenied(higher.map(({ fullName }) => fullName)),
        );
      }
      const changedIds = rows
        .filter((row) => row.status !== status)
        .map(({ id }) => id);
      if (changedIds.length > 0) {
        await tx
          .update(member)
          .set({ status, updatedAt: new Date() })
          .where(inArray(member.id, changedIds));
      }
      return { changedIds, unchanged: rows.length - changedIds.length };
    },
  };
}

export async function prepareDeleteMember(
  actor: Actor,
  memberId: string,
): Promise<PreparedChange<void>> {
  assertCanWriteMembers(actor, "Tylko zarząd może usuwać członków.");
  await requireMember(db, memberId);
  return {
    actor,
    origin: "member.delete",
    memberIds: [memberId],
    mutate: async (tx) => {
      await assertNotHigherMember(tx, actor.permissions.memberId, memberId);
      await deleteMemberRecord(tx, memberId);
    },
  };
}
