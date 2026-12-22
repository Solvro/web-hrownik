import { isNull } from "drizzle-orm";

import type { Transaction } from "@/db";
import { db } from "@/db";
import { boardSettings, boardTerm } from "@/db/schema/boards";
import { teamMember } from "@/db/schema/projects";
import {
  permissionGrant,
  permissionGroup,
  roleAssignment,
  roleDefinition,
  roleDefinitionPermissionGroup,
} from "@/db/schema/roles";
import { retryOnSerializationFailure } from "@/lib/access/retry";
import { OperationError } from "@/lib/operation-error";
import {
  ACCOUNT_LINK_DENIED,
  BOARD_TERM_SWITCH_DENIED,
  HIGHER_MEMBER_DENIED,
  ROLE_HIERARCHY_DENIED,
  UPCOMING_TERM_DENIED,
} from "@/lib/roles/messages";

export {
  ROLE_HIERARCHY_DENIED,
  BOARD_TERM_SWITCH_DENIED,
} from "@/lib/roles/messages";

/**
 * Read from the transaction, never from cached permissions or client input.
 * Only active assignments and memberships matter: ended ones grant nothing,
 * so editing history is not a role change.
 */
export async function snapshot(tx: Transaction) {
  const [
    roles,
    groups,
    grants,
    links,
    assignments,
    memberships,
    settings,
    terms,
  ] = await Promise.all([
    tx.select().from(roleDefinition),
    tx.select().from(permissionGroup),
    tx.select().from(permissionGrant),
    tx.select().from(roleDefinitionPermissionGroup),
    tx.select().from(roleAssignment).where(isNull(roleAssignment.endedAt)),
    tx.select().from(teamMember).where(isNull(teamMember.leftAt)),
    tx.select().from(boardSettings),
    tx.select().from(boardTerm),
  ]);
  const groupGrants = new Map(
    groups.map((group) => [
      group.id,
      grants
        .filter((grant) => grant.permissionGroupId === group.id)
        .map((grant) => `${grant.resource}:${grant.action}`)
        .toSorted(),
    ]),
  );
  // Rank = distinct grants of one role; overlapping groups don't add up.
  const roleGrants = new Map(
    roles.map((role) => [
      role.id,
      new Set(
        links
          .filter((link) => link.roleDefinitionId === role.id)
          .flatMap((link) => groupGrants.get(link.permissionGroupId) ?? []),
      ),
    ]),
  );
  return {
    roles,
    groups,
    links,
    groupGrants,
    roleGrants,
    assignments,
    memberships,
    terms,
    activeBoardTermId: settings[0]?.activeBoardTermId ?? null,
  };
}

type Snapshot = Awaited<ReturnType<typeof snapshot>>;

const roleRank = (state: Snapshot, roleId: string) =>
  state.roleGrants.get(roleId)?.size ?? 0;

const scopeOf = (state: Snapshot, roleId: string) =>
  state.roles.find((role) => role.id === roleId)?.scope;

/**
 * A term that is over: it ended, or it started before the active one.
 * Upcoming terms are not history: their rows decide the next board.
 */
export function isPastTerm(
  state: Snapshot,
  termId: string,
  now: Date,
): boolean {
  const term = state.terms.find(({ id }) => id === termId);
  const active = state.terms.find(({ id }) => id === state.activeBoardTermId);
  if (term === undefined || term.id === active?.id) {
    return false;
  }
  return (
    (term.endsAt !== null && term.endsAt < now) ||
    (term.startsAt !== null &&
      active?.startsAt != null &&
      term.startsAt < active.startsAt)
  );
}

/** Neither active nor over: its rows decide the next board. */
export function isUpcomingTerm(
  state: Snapshot,
  termId: string,
  now: Date,
): boolean {
  return termId !== state.activeBoardTermId && !isPastTerm(state, termId, now);
}

/**
 * Roles the member holds now or will hold once an upcoming board term starts:
 * what is at stake when someone else changes their account.
 */
export function roleIdsIncludingUpcoming(
  state: Snapshot,
  memberId: string,
  now: Date,
): string[] {
  return [
    ...state.assignments
      .filter(
        (row) =>
          row.memberId === memberId &&
          (scopeOf(state, row.roleDefinitionId) !== "board" ||
            row.boardTermId === null ||
            !isPastTerm(state, row.boardTermId, now)),
      )
      .map((row) => row.roleDefinitionId),
    ...state.memberships
      .filter((row) => row.memberId === memberId)
      .map((row) => row.roleDefinitionId),
  ];
}

/** Roles that currently give the actor authority (board roles only in the active term). */
function heldRoleIds(state: Snapshot, actorMemberId: string): Set<string> {
  return new Set([
    ...state.assignments
      .filter(
        (row) =>
          row.memberId === actorMemberId &&
          (scopeOf(state, row.roleDefinitionId) !== "board" ||
            row.boardTermId === state.activeBoardTermId),
      )
      .map((row) => row.roleDefinitionId),
    // Team roles only; any other role on a team grants nothing.
    ...state.memberships
      .filter(
        (row) =>
          row.memberId === actorMemberId &&
          scopeOf(state, row.roleDefinitionId) === "project_team",
      )
      .map((row) => row.roleDefinitionId),
  ]);
}

interface Row {
  roleId: string;
  memberId: string;
  /** Board row of a past term: history, grants nothing any more. */
  past: boolean;
  /** Board row of a term that hasn't started: only the top level decides it. */
  upcoming: boolean;
}

/**
 * Active rows grouped by who holds which role where, so bulk replacements
 * cancel out. Dates are left out: moving a start date is not a role change,
 * and form round-trips may shift it.
 */
function activeRows(
  state: Snapshot,
  now: Date,
): Map<string, Row & { count: number }> {
  const result = new Map<string, Row & { count: number }>();
  const add = (row: Row, values: unknown[]) => {
    const key = JSON.stringify(values);
    result.set(key, { ...row, count: (result.get(key)?.count ?? 0) + 1 });
  };
  for (const row of state.assignments) {
    add(
      {
        roleId: row.roleDefinitionId,
        memberId: row.memberId,
        past:
          scopeOf(state, row.roleDefinitionId) === "board" &&
          row.boardTermId !== null &&
          isPastTerm(state, row.boardTermId, now),
        upcoming:
          scopeOf(state, row.roleDefinitionId) === "board" &&
          row.boardTermId !== null &&
          isUpcomingTerm(state, row.boardTermId, now),
      },
      [
        "role",
        row.memberId,
        row.roleDefinitionId,
        row.boardTermId,
        row.sectionId,
        row.projectId,
      ],
    );
  }
  for (const row of state.memberships) {
    add(
      {
        roleId: row.roleDefinitionId,
        memberId: row.memberId,
        past: false,
        upcoming: false,
      },
      ["team", row.memberId, row.roleDefinitionId, row.teamId],
    );
  }
  return result;
}

/** Shared authority calculation for transaction guards and server-rendered UI hints. */
export function computeAuthority(state: Snapshot, actorMemberId: string) {
  const held = heldRoleIds(state, actorMemberId);
  const rank = Math.max(0, ...[...held].map((id) => roleRank(state, id)));
  const topRank = Math.max(
    0,
    ...state.roles.map(({ id }) => roleRank(state, id)),
  );
  // Nobody outranks the top level, so its holders manage each other's roles
  // (otherwise nobody could ever hand over the board) but never their own.
  const isTop = rank > 0 && rank === topRank;
  // Stacking several lower roles must not add up to more than the actor has.
  // Like getMemberPermissions: project rows and team roles grant nothing
  // globally, only the right to lead a project.
  const actorGrants = new Set(
    state.assignments
      .filter(
        (row) =>
          row.memberId === actorMemberId &&
          row.projectId === null &&
          held.has(row.roleDefinitionId),
      )
      .flatMap((row) => [
        ...(state.roleGrants.get(row.roleDefinitionId) ?? []),
      ]),
  );
  const leadsProject = [...held].some(
    (id) => state.roleGrants.get(id)?.has("project_team:lead") === true,
  );
  // Managing every project includes leading any of them (see canManageProject).
  if (leadsProject || actorGrants.has("projects:write")) {
    actorGrants.add("project_team:lead");
  }
  const heldGroupIds = new Set(
    state.links
      .filter((link) => held.has(link.roleDefinitionId))
      .map((link) => link.permissionGroupId),
  );
  const canManage = (
    counts: number[],
    own: boolean,
    grantSets: Iterable<string>[],
  ) =>
    grantSets.every((grants) =>
      [...grants].every((grant) => actorGrants.has(grant)),
    ) &&
    (counts.every((count) => count < rank) ||
      (isTop && !own && counts.every((count) => count <= rank)));
  return {
    rank,
    topRank,
    isTop,
    grants: actorGrants,
    heldRoleIds: held,
    heldGroupIds,
    canManage,
    canManageRole: (roleId: string, options?: { targetMemberId: string }) =>
      state.roleGrants.has(roleId) &&
      canManage(
        [roleRank(state, roleId)],
        options === undefined
          ? held.has(roleId)
          : options.targetMemberId === actorMemberId,
        [state.roleGrants.get(roleId) ?? []],
      ),
    canManageGroup: (groupId: string) =>
      state.groupGrants.has(groupId) &&
      canManage(
        [state.groupGrants.get(groupId)?.length ?? 0],
        heldGroupIds.has(groupId),
        [state.groupGrants.get(groupId) ?? []],
      ),
  };
}

/**
 * Whether the member's highest role, counting the upcoming board terms, ranks
 * above the actor's. Nobody is above themselves.
 */
export function isHigherMember(
  state: Snapshot,
  actorMemberId: string,
  memberId: string,
  now = new Date(),
): boolean {
  if (memberId === actorMemberId) {
    return false;
  }
  const { rank } = computeAuthority(state, actorMemberId);
  return roleIdsIncludingUpcoming(state, memberId, now).some(
    (roleId) => roleRank(state, roleId) > rank,
  );
}

/**
 * Nobody changes anything about a person with higher permissions than theirs.
 * Pass the transaction that makes the change, so a role change can't race it.
 */
export async function assertNotHigherMember(
  tx: Transaction,
  actorMemberId: string,
  ...memberIds: string[]
): Promise<void> {
  const state = await snapshot(tx);
  const now = new Date();
  if (
    memberIds.some((memberId) =>
      isHigherMember(state, actorMemberId, memberId, now),
    )
  ) {
    throw new OperationError("forbidden", HIGHER_MEMBER_DENIED);
  }
}

/**
 * Whoever controls a person's sign-in data or linked accounts gets all their
 * access, so doing that for someone else takes being able to hand out every
 * one of their roles. A seat in the next board only the top level hands out.
 */
export function assertCouldHandOutRolesOf(
  state: Snapshot,
  actorMemberId: string,
  memberId: string,
  deniedMessage: string,
  field?: string,
): void {
  if (memberId === actorMemberId) {
    return;
  }
  const authority = computeAuthority(state, actorMemberId);
  const now = new Date();
  const holdsUpcomingSeat = state.assignments.some(
    (row) =>
      row.memberId === memberId &&
      row.boardTermId !== null &&
      isUpcomingTerm(state, row.boardTermId, now),
  );
  if (holdsUpcomingSeat && !authority.isTop) {
    throw new OperationError("forbidden", UPCOMING_TERM_DENIED, field);
  }
  const outranked = roleIdsIncludingUpcoming(state, memberId, now).some(
    (roleId) => !authority.canManageRole(roleId, { targetMemberId: memberId }),
  );
  if (outranked) {
    throw new OperationError("forbidden", deniedMessage, field);
  }
}

/** For every path where the actor picks which account a person gets. */
export async function assertCanLinkAccounts(
  tx: Transaction,
  actorMemberId: string,
  ...memberIds: string[]
): Promise<void> {
  await assertNotHigherMember(tx, actorMemberId, ...memberIds);
  const state = await snapshot(tx);
  for (const memberId of memberIds) {
    assertCouldHandOutRolesOf(
      state,
      actorMemberId,
      memberId,
      ACCOUNT_LINK_DENIED,
    );
  }
}

function assertChanges(
  before: Snapshot,
  after: Snapshot,
  actorMemberId: string,
) {
  const authority = computeAuthority(before, actorMemberId);
  const { heldRoleIds: held, isTop } = authority;
  const assertAllowed = (
    counts: number[],
    own: boolean,
    grantSets: Iterable<string>[],
  ) => {
    if (!authority.canManage(counts, own, grantSets)) {
      throw new OperationError("forbidden", ROLE_HIERARCHY_DENIED);
    }
  };
  const grantsOf = (state: Snapshot, roleId: string) =>
    state.roleGrants.get(roleId) ?? [];

  // Switching the term activates and deactivates whole boards at once.
  if (before.activeBoardTermId !== after.activeBoardTermId && !isTop) {
    throw new OperationError("forbidden", BOARD_TERM_SWITCH_DENIED);
  }

  const now = new Date();
  const beforeRows = activeRows(before, now);
  const afterRows = activeRows(after, now);
  for (const key of new Set([...beforeRows.keys(), ...afterRows.keys()])) {
    const previous = beforeRows.get(key);
    const next = afterRows.get(key);
    const row = previous ?? next;
    const removedOnly = (next?.count ?? 0) < (previous?.count ?? 0);
    // Dropping a row of a past board term changes nobody's authority.
    if (
      row !== undefined &&
      previous?.count !== next?.count &&
      !(row.past && removedOnly)
    ) {
      assertAllowed(
        [roleRank(before, row.roleId), roleRank(after, row.roleId)],
        row.memberId === actorMemberId,
        [grantsOf(before, row.roleId), grantsOf(after, row.roleId)],
      );
      if (row.upcoming && !isTop) {
        throw new OperationError("forbidden", UPCOMING_TERM_DENIED);
      }
    }
  }

  // Definitions too: a lower role must not become an equal/higher one,
  // including when it gains grants through an existing shared group.
  const roleState = (state: Snapshot, id: string) =>
    JSON.stringify([
      state.roles.find((role) => role.id === id),
      [...(state.roleGrants.get(id) ?? [])].toSorted(),
      state.links
        .filter((link) => link.roleDefinitionId === id)
        .map((link) => link.permissionGroupId)
        .toSorted(),
    ]);
  const heldAfter = heldRoleIds(after, actorMemberId);
  for (const id of new Set([
    ...before.roleGrants.keys(),
    ...after.roleGrants.keys(),
  ])) {
    if (roleState(before, id) !== roleState(after, id)) {
      assertAllowed(
        [roleRank(before, id), roleRank(after, id)],
        held.has(id) || heldAfter.has(id),
        [grantsOf(before, id), grantsOf(after, id)],
      );
    }
  }

  const heldGroups = new Set(
    [...before.links, ...after.links]
      .filter(
        (link) =>
          held.has(link.roleDefinitionId) ||
          heldAfter.has(link.roleDefinitionId),
      )
      .map((link) => link.permissionGroupId),
  );
  for (const id of new Set([
    ...before.groupGrants.keys(),
    ...after.groupGrants.keys(),
  ])) {
    const groupState = (state: Snapshot) =>
      JSON.stringify([
        state.groups.find((group) => group.id === id),
        state.groupGrants.get(id),
      ]);
    if (groupState(before) !== groupState(after)) {
      const grantsBefore = before.groupGrants.get(id) ?? [];
      const grantsAfter = after.groupGrants.get(id) ?? [];
      assertAllowed(
        [grantsBefore.length, grantsAfter.length],
        heldGroups.has(id),
        [grantsBefore, grantsAfter],
      );
    }
  }
}

/** The caller must roll back on failure. Covers cascades and bulk replacements too. */
export async function guardRoleHierarchy<T>(
  tx: Transaction,
  actorMemberId: string,
  mutate: (tx: Transaction) => Promise<T>,
): Promise<T> {
  const before = await snapshot(tx);
  const result = await mutate(tx);
  assertChanges(before, await snapshot(tx), actorMemberId);
  return result;
}

/** Serializable reads prevent concurrent demotion/grant edits from bypassing the check. */
export async function withRoleHierarchy<T>(
  actorMemberId: string,
  mutate: (tx: Transaction) => Promise<T>,
): Promise<T> {
  return retryOnSerializationFailure(async () =>
    db.transaction(
      async (tx) => guardRoleHierarchy(tx, actorMemberId, mutate),
      { isolationLevel: "serializable" },
    ),
  );
}
