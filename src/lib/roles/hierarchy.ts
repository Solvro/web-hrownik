import { isNull } from "drizzle-orm";

import type { Transaction } from "@/db";
import { db } from "@/db";
import { boardSettings } from "@/db/schema/boards";
import { teamMember } from "@/db/schema/projects";
import {
  permissionGrant,
  permissionGroup,
  roleAssignment,
  roleDefinition,
  roleDefinitionPermissionGroup,
} from "@/db/schema/roles";
import { retryOnSerializationFailure } from "@/lib/access/retry";

export const ROLE_HIERARCHY_DENIED =
  "Możesz nadawać, odbierać i zmieniać tylko role oraz grupy z mniejszą liczbą uprawnień niż Twoja najwyższa aktywna rola.";

export const BOARD_TERM_SWITCH_DENIED =
  "Aktywną kadencję zarządu może zmienić tylko osoba z najwyższym poziomem uprawnień.";

/**
 * Read from the transaction, never from cached permissions or client input.
 * Only active assignments and memberships matter: ended ones grant nothing,
 * so editing history is not a role change.
 */
async function snapshot(tx: Transaction) {
  const [roles, groups, grants, links, assignments, memberships, settings] =
    await Promise.all([
      tx.select().from(roleDefinition),
      tx.select().from(permissionGroup),
      tx.select().from(permissionGrant),
      tx.select().from(roleDefinitionPermissionGroup),
      tx.select().from(roleAssignment).where(isNull(roleAssignment.endedAt)),
      tx.select().from(teamMember).where(isNull(teamMember.leftAt)),
      tx.select().from(boardSettings),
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
    activeBoardTermId: settings[0]?.activeBoardTermId ?? null,
  };
}

type Snapshot = Awaited<ReturnType<typeof snapshot>>;

const roleRank = (state: Snapshot, roleId: string) =>
  state.roleGrants.get(roleId)?.size ?? 0;

/** Roles that currently give the actor authority (board roles only in the active term). */
function heldRoleIds(state: Snapshot, actorMemberId: string): Set<string> {
  const boardRoleIds = new Set(
    state.roles.filter((role) => role.scope === "board").map(({ id }) => id),
  );
  return new Set([
    ...state.assignments
      .filter(
        (row) =>
          row.memberId === actorMemberId &&
          (!boardRoleIds.has(row.roleDefinitionId) ||
            row.boardTermId === state.activeBoardTermId),
      )
      .map((row) => row.roleDefinitionId),
    ...state.memberships
      .filter((row) => row.memberId === actorMemberId)
      .map((row) => row.roleDefinitionId),
  ]);
}

/** Forms round dates to calendar days; replacing unchanged rows is not a role change. */
function day(value: Date): string {
  return `${value.getFullYear()}-${value.getMonth()}-${value.getDate()}`;
}

interface Row {
  roleId: string;
  memberId: string;
}

/** Active rows grouped by everything that defines them, so bulk replacements cancel out. */
function activeRows(state: Snapshot): Map<string, Row & { count: number }> {
  const result = new Map<string, Row & { count: number }>();
  const add = (row: Row, values: unknown[]) => {
    const key = JSON.stringify(values);
    result.set(key, { ...row, count: (result.get(key)?.count ?? 0) + 1 });
  };
  for (const row of state.assignments) {
    add({ roleId: row.roleDefinitionId, memberId: row.memberId }, [
      "role",
      row.memberId,
      row.roleDefinitionId,
      row.boardTermId,
      row.sectionId,
      row.projectId,
      day(row.startedAt),
    ]);
  }
  for (const row of state.memberships) {
    add({ roleId: row.roleDefinitionId, memberId: row.memberId }, [
      "team",
      row.memberId,
      row.roleDefinitionId,
      row.teamId,
      day(row.joinedAt),
    ]);
  }
  return result;
}

function assertChanges(
  before: Snapshot,
  after: Snapshot,
  actorMemberId: string,
) {
  const held = heldRoleIds(before, actorMemberId);
  const rank = Math.max(0, ...[...held].map((id) => roleRank(before, id)));
  const topRank = Math.max(
    0,
    ...before.roles.map(({ id }) => roleRank(before, id)),
  );
  // Nobody outranks the top level, so its holders manage each other's roles
  // (otherwise nobody could ever hand over the board) but never their own.
  const isTop = rank > 0 && rank === topRank;
  const allowed = (counts: number[], own: boolean) =>
    counts.every((count) => count < rank) ||
    (isTop && !own && counts.every((count) => count <= rank));
  const assertAllowed = (counts: number[], own: boolean) => {
    if (!allowed(counts, own)) {
      throw new Error(ROLE_HIERARCHY_DENIED);
    }
  };

  // Switching the term activates and deactivates whole boards at once.
  if (before.activeBoardTermId !== after.activeBoardTermId && !isTop) {
    throw new Error(BOARD_TERM_SWITCH_DENIED);
  }

  const beforeRows = activeRows(before);
  const afterRows = activeRows(after);
  for (const key of new Set([...beforeRows.keys(), ...afterRows.keys()])) {
    const previous = beforeRows.get(key);
    const next = afterRows.get(key);
    if (previous?.count !== next?.count) {
      const row = previous ?? next;
      if (row !== undefined) {
        assertAllowed(
          [roleRank(before, row.roleId), roleRank(after, row.roleId)],
          row.memberId === actorMemberId,
        );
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
      assertAllowed(
        [
          before.groupGrants.get(id)?.length ?? 0,
          after.groupGrants.get(id)?.length ?? 0,
        ],
        heldGroups.has(id),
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
