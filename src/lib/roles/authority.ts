import { eq } from "drizzle-orm";

import { db } from "@/db";
import { team, teamMember } from "@/db/schema/projects";
import { roleAssignment } from "@/db/schema/roles";
import type { OperationDecision } from "@/lib/authorization/decisions";
import { assignmentKey } from "@/lib/roles/access";
import type {
  AssignmentDecisions,
  AssignmentRow,
  RoleAssignmentAccess,
  RoleSettingsAccess,
} from "@/lib/roles/access";
import {
  computeAuthority,
  isHigherMember,
  isPastTerm,
  snapshot,
} from "@/lib/roles/hierarchy";
import {
  HIGHER_MEMBER_DENIED,
  UPCOMING_TERM_DENIED,
} from "@/lib/roles/messages";

const hierarchyReason =
  "Ta rola lub grupa ma zbyt wysoki poziom albo uprawnienia, których nie możesz nadawać. Własną rolę zarządu może zmienić tylko inna osoba z zarządu.";
const allowed: OperationDecision = { allowed: true };
const decide = (
  permitted: boolean,
  reason = hierarchyReason,
): OperationDecision => (permitted ? allowed : { allowed: false, reason });

/** A consistent, uncached snapshot; transaction guards remain authoritative. */
export async function getRoleAuthority(memberId: string) {
  return db.transaction(
    async (tx) => computeAuthority(await snapshot(tx), memberId),
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );
}

/** Whether the actor may change anything about this person at all. */
export async function getMemberChangeAccess(
  actorMemberId: string | undefined,
  memberId: string,
): Promise<OperationDecision> {
  if (actorMemberId === undefined) {
    return allowed;
  }
  return db.transaction(
    async (tx) =>
      decide(
        !isHigherMember(await snapshot(tx), actorMemberId, memberId),
        HIGHER_MEMBER_DENIED,
      ),
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );
}

/** Members the actor may not change, for disabling them in lists. */
export async function getHigherMemberIds(
  actorMemberId: string,
  memberIds: readonly string[],
): Promise<string[]> {
  return db.transaction(
    async (tx) => {
      const state = await snapshot(tx);
      return memberIds.filter((memberId) =>
        isHigherMember(state, actorMemberId, memberId),
      );
    },
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );
}

/** Assignment editors receive options and operation decisions, never definition/matrix policy. */
export async function getRoleAssignmentAccess(
  memberId: string | undefined,
  scope: { memberId?: string; projectId?: string } = {},
): Promise<RoleAssignmentAccess> {
  return db.transaction(
    async (tx) => {
      const state = await snapshot(tx);
      // History is deliberately included: clients must not infer editability from dates.
      const scoped =
        scope.memberId !== undefined || scope.projectId !== undefined;
      const [assignments, memberships] = scoped
        ? await Promise.all([
            tx
              .select()
              .from(roleAssignment)
              .where(
                scope.memberId === undefined
                  ? eq(roleAssignment.projectId, scope.projectId ?? "")
                  : eq(roleAssignment.memberId, scope.memberId),
              ),
            tx
              .select({
                memberId: teamMember.memberId,
                roleDefinitionId: teamMember.roleDefinitionId,
                endedAt: teamMember.leftAt,
              })
              .from(teamMember)
              .innerJoin(team, eq(teamMember.teamId, team.id))
              .where(
                scope.memberId === undefined
                  ? eq(team.projectId, scope.projectId ?? "")
                  : eq(teamMember.memberId, scope.memberId),
              ),
          ])
        : [[], []];
      const actorId = memberId ?? "";
      const authority = computeAuthority(state, actorId);
      const now = new Date();
      const pastTermIds = new Set(
        state.terms
          .filter((term) => isPastTerm(state, term.id, now))
          .map(({ id }) => id),
      );
      const availableTermIds = state.terms
        .filter(
          (term) =>
            authority.isTop ||
            term.id === state.activeBoardTermId ||
            pastTermIds.has(term.id),
        )
        .map(({ id }) => id);
      const decisions = (row: AssignmentRow): AssignmentDecisions => {
        const history = row.endedAt != null && row.endedAt !== "";
        const past =
          row.boardTermId != null && pastTermIds.has(row.boardTermId);
        const upcoming =
          row.boardTermId != null &&
          row.boardTermId !== state.activeBoardTermId &&
          !past;
        const canChange =
          memberId !== undefined &&
          (history ||
            past ||
            authority.canManageRole(row.roleDefinitionId, {
              targetMemberId: row.memberId ?? "",
            }));
        const restriction = !history && upcoming && !authority.isTop;
        const change = decide(
          !restriction && canChange,
          restriction ? UPCOMING_TERM_DENIED : hierarchyReason,
        );
        return {
          change,
          target: decide(
            !restriction &&
              memberId !== undefined &&
              (history ||
                authority.canManageRole(row.roleDefinitionId, {
                  targetMemberId: row.memberId ?? "",
                })),
          ),
          end: change,
          remove: change,
          reactivate: decide(
            memberId !== undefined &&
              !restriction &&
              authority.canManageRole(row.roleDefinitionId, {
                targetMemberId: row.memberId ?? "",
              }),
          ),
          // A start date does not alter anyone's authority. Upcoming boards stay read-only in the UI.
          startDate: decide(
            memberId !== undefined && !restriction,
            restriction ? UPCOMING_TERM_DENIED : hierarchyReason,
          ),
        };
      };
      const rows: AssignmentRow[] = [...assignments, ...memberships];
      return {
        actorId,
        assignableRoleIds:
          memberId === undefined
            ? []
            : state.roles
                .filter(({ id }) =>
                  authority.canManageRole(id, { targetMemberId: "" }),
                )
                .map(({ id }) => id),
        selfAssignableRoleIds:
          memberId === undefined
            ? []
            : state.roles
                .filter(({ id }) =>
                  authority.canManageRole(id, { targetMemberId: actorId }),
                )
                .map(({ id }) => id),
        availableTermIds: memberId === undefined ? [] : availableTermIds,
        decisions: Object.fromEntries(
          rows.map((row) => [assignmentKey(row), decisions(row)]),
        ),
      };
    },
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );
}

/** The board page only needs a decision for this operation. */
export async function getBoardTermAccess(
  memberId: string | undefined,
): Promise<OperationDecision> {
  const authority =
    memberId === undefined ? null : await getRoleAuthority(memberId);
  return decide(
    authority?.isTop ?? false,
    "Aktywną kadencję może zmienić tylko osoba z najwyższym poziomem uprawnień.",
  );
}

/** Definition and permission-matrix decisions are computed only for the settings editor. */
export async function getRoleSettingsAccess(
  memberId: string,
): Promise<RoleSettingsAccess> {
  return db.transaction(
    async (tx) => {
      const state = await snapshot(tx);
      const authority = computeAuthority(state, memberId);
      const roleIds = state.roles.map(({ id }) => id);
      const groupIds = state.groups.map(({ id }) => id);
      const canChangeGroup = (groupId: string, nextGrants: Set<string>) => {
        const previous = state.groupGrants.get(groupId) ?? [];
        if (
          !authority.canManage(
            [previous.length, nextGrants.size],
            authority.heldGroupIds.has(groupId),
            [previous, nextGrants],
          )
        ) {
          return false;
        }
        return state.roles.every((role) => {
          const links = state.links.filter(
            (link) => link.roleDefinitionId === role.id,
          );
          if (!links.some((link) => link.permissionGroupId === groupId)) {
            return true;
          }
          const next = new Set(
            links.flatMap((link) =>
              link.permissionGroupId === groupId
                ? [...nextGrants]
                : (state.groupGrants.get(link.permissionGroupId) ?? []),
            ),
          );
          const before = state.roleGrants.get(role.id) ?? new Set<string>();
          return authority.canManage(
            [before.size, next.size],
            authority.heldRoleIds.has(role.id),
            [before, next],
          );
        });
      };
      return {
        roles: Object.fromEntries(
          roleIds.map((id) => [id, decide(authority.canManageRole(id))]),
        ),
        groups: Object.fromEntries(
          groupIds.map((id) => {
            const linked = state.links.some(
              (link) => link.permissionGroupId === id,
            );
            return [
              id,
              {
                update: decide(authority.canManageGroup(id)),
                remove: decide(
                  authority.canManageGroup(id) && !linked,
                  linked
                    ? "Nie można usunąć grupy przypisanej do ról. Najpierw odłącz ją od ról."
                    : hierarchyReason,
                ),
              },
            ];
          }),
        ),
        attachableGroupIds: groupIds.filter((id) =>
          authority.canManage([state.groupGrants.get(id)?.length ?? 0], false, [
            state.groupGrants.get(id) ?? [],
          ]),
        ),
        editableGrantKeys: Object.fromEntries(
          groupIds.map((id) => [
            id,
            [...authority.grants].filter((grant) => {
              const next = new Set(state.groupGrants.get(id));
              if (next.has(grant)) {
                next.delete(grant);
              } else {
                next.add(grant);
              }
              return canChangeGroup(id, next);
            }),
          ]),
        ),
        rolePermissionCounts: Object.fromEntries(
          roleIds.map((id) => [id, state.roleGrants.get(id)?.size ?? 0]),
        ),
      };
    },
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );
}
