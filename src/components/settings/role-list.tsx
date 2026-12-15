"use client";
import { Pencil, Plus } from "lucide-react";
import type { ReactNode } from "react";
import { useState } from "react";

import { deleteRoleDefinition } from "@/actions/roles";
import { DeleteButton } from "@/components/delete-button";
import type { RoleDefinitionData } from "@/components/settings/role-form";
import { RoleForm } from "@/components/settings/role-form";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogTrigger } from "@/components/ui/dialog";
import { DisabledReason } from "@/components/ui/disabled-reason";
import type { RoleSettingsAccess } from "@/lib/roles/access";

const scopeLabels = {
  board: "Zarząd",
  section: "Sekcja",
  project_team: "Zespół projektu",
  project: "Projekt",
} as const;

export function RoleList({
  settingsAccess,
  roles,
  permissionGroups,
  accessCards = {},
}: {
  settingsAccess: RoleSettingsAccess;
  roles: RoleDefinitionData[];
  permissionGroups: { id: string; name: string }[];
  accessCards?: Record<string, ReactNode>;
}) {
  const [createOpen, setCreateOpen] = useState(false);
  const [editingRoleId, setEditingRoleId] = useState<string | null>(null);
  const groupNameById = new Map(
    permissionGroups.map((group) => [group.id, group.name]),
  );

  return (
    <div className="space-y-3">
      <div className="flex justify-end">
        <Dialog open={createOpen} onOpenChange={setCreateOpen}>
          <DialogTrigger asChild>
            <Button>
              <Plus />
              Dodaj rolę
            </Button>
          </DialogTrigger>
          <RoleForm
            settingsAccess={settingsAccess}
            permissionGroups={permissionGroups}
            onSaved={() => {
              setCreateOpen(false);
            }}
          />
        </Dialog>
      </div>
      <ul className="divide-y rounded-md border">
        {roles.map((role) => (
          <li
            key={role.id}
            className="flex items-center justify-between gap-2 p-3 text-sm"
          >
            <div className="min-w-0 space-y-1">
              <div className="flex items-center gap-2">
                <span className="font-medium">{role.name}</span>
                <span className="text-muted-foreground text-xs">
                  {settingsAccess.rolePermissionCounts[role.id] ?? 0} uprawnień
                </span>
                <Badge variant="outline">{scopeLabels[role.scope]}</Badge>
              </div>
              <div className="flex flex-wrap gap-1">
                {role.permissionGroupIds.length === 0 ? (
                  <span className="text-muted-foreground text-xs">
                    Bez grup uprawnień
                  </span>
                ) : (
                  role.permissionGroupIds.map((groupId) => (
                    <Badge key={groupId} variant="secondary">
                      {groupNameById.get(groupId) ?? groupId}
                    </Badge>
                  ))
                )}
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <Dialog
                open={editingRoleId === role.id}
                onOpenChange={(open) => {
                  setEditingRoleId(open ? role.id : null);
                }}
              >
                <DisabledReason decision={settingsAccess.roles[role.id]}>
                  <DialogTrigger asChild>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={
                        !(settingsAccess.roles[role.id]?.allowed ?? false)
                      }
                    >
                      <Pencil />
                      Edytuj
                    </Button>
                  </DialogTrigger>
                </DisabledReason>
                <RoleForm
                  settingsAccess={settingsAccess}
                  role={role}
                  permissionGroups={permissionGroups}
                  accessCard={accessCards[role.id]}
                  onSaved={() => {
                    setEditingRoleId(null);
                  }}
                />
              </Dialog>
              <DisabledReason decision={settingsAccess.roles[role.id]}>
                <DeleteButton
                  disabled={!(settingsAccess.roles[role.id]?.allowed ?? false)}
                  action={deleteRoleDefinition.bind(null, role.id)}
                  confirmMessage={`Na pewno usunąć rolę "${role.name}"?`}
                >
                  Usuń
                </DeleteButton>
              </DisabledReason>
            </div>
          </li>
        ))}
        {roles.length === 0 ? (
          <li className="text-muted-foreground p-3 text-sm">Brak ról</li>
        ) : null}
      </ul>
    </div>
  );
}
