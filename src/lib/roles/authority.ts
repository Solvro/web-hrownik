import { db } from "@/db";
import { computeAuthority, isPastTerm, snapshot } from "@/lib/roles/hierarchy";

/** A consistent, uncached snapshot; transaction guards remain authoritative. */
export async function getRoleAuthority(memberId: string) {
  return db.transaction(
    async (tx) => computeAuthority(await snapshot(tx), memberId),
    {
      isolationLevel: "repeatable read",
      accessMode: "read only",
    },
  );
}

/** Only decisions and identifiers cross the server/client boundary. */
export async function getRoleAuthorityHints(memberId: string | undefined) {
  if (memberId === undefined) {
    return null;
  }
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
        actorId: memberId,
        isTop: authority.isTop,
        assignableRoleIds: roleIds.filter((id) =>
          authority.canManageRole(id, { targetMemberId: "" }),
        ),
        selfAssignableRoleIds: roleIds.filter((id) =>
          authority.canManageRole(id, { targetMemberId: memberId }),
        ),
        manageableRoleIds: roleIds.filter((id) => authority.canManageRole(id)),
        manageableGroupIds: groupIds.filter(
          (id) =>
            authority.canManageGroup(id) &&
            canChangeGroup(id, new Set(state.groupGrants.get(id))),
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
        pastTermIds: state.terms
          .filter((term) => isPastTerm(state, term.id, new Date()))
          .map(({ id }) => id),
        availableTermIds: state.terms
          .filter(
            (term) =>
              authority.isTop ||
              term.id === state.activeBoardTermId ||
              isPastTerm(state, term.id, new Date()),
          )
          .map(({ id }) => id),
      };
    },
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );
}
