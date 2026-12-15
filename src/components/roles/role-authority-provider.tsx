"use client";

import { createContext, useContext } from "react";
import type { ReactNode } from "react";

import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import type { getRoleAuthorityHints } from "@/lib/roles/authority";

export type RoleAuthorityHints = Awaited<
  ReturnType<typeof getRoleAuthorityHints>
>;
const AuthorityContext = createContext<RoleAuthorityHints>(null);

export const roleReadOnlyReason =
  "Tylko do odczytu — możesz zmieniać niższe role i grupy z uprawnieniami, które samodzielnie możesz nadawać. Własną rolę zarządu może zmienić tylko inna osoba z zarządu.";

export function RoleAuthorityProvider({
  value,
  children,
}: {
  value: RoleAuthorityHints;
  children: ReactNode;
}) {
  return (
    <AuthorityContext.Provider value={value}>
      {children}
    </AuthorityContext.Provider>
  );
}

export function useRoleAuthority() {
  const hints = useContext(AuthorityContext);
  const canAssign = (roleId: string, memberId?: string) =>
    (memberId === hints?.actorId
      ? hints?.selfAssignableRoleIds
      : hints?.assignableRoleIds
    )?.includes(roleId) ?? false;
  const canRemove = (row: {
    roleDefinitionId: string;
    memberId?: string;
    endedAt?: string | Date | null;
    boardTermId?: string | null;
  }) =>
    row.roleDefinitionId === "" ||
    (row.endedAt != null && row.endedAt !== "") ||
    (row.boardTermId != null &&
      (hints?.pastTermIds.includes(row.boardTermId) ?? false)) ||
    ((row.boardTermId == null ||
      (hints?.availableTermIds.includes(row.boardTermId) ?? false)) &&
      canAssign(row.roleDefinitionId, row.memberId));
  return { hints, canAssign, canRemove };
}

export function RoleReadOnly({
  locked,
  children,
}: {
  locked: boolean;
  children: ReactNode;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <div
          role={locked ? "group" : undefined}
          aria-label={locked ? roleReadOnlyReason : undefined}
          tabIndex={locked ? 0 : undefined}
        >
          <fieldset
            disabled={locked}
            aria-label={locked ? roleReadOnlyReason : undefined}
            className="min-w-0 border-0 p-0"
          >
            {children}
          </fieldset>
        </div>
      </TooltipTrigger>
      {locked ? <TooltipContent>{roleReadOnlyReason}</TooltipContent> : null}
    </Tooltip>
  );
}
