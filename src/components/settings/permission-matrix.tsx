"use client";
import { Pencil, Plus } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";

import {
  deletePermissionGroup,
  setPermissionGrant,
} from "@/actions/permission-groups";
import { DeleteButton } from "@/components/delete-button";
import { PermissionGroupForm } from "@/components/settings/permission-group-form";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogTrigger } from "@/components/ui/dialog";
import { DisabledReason } from "@/components/ui/disabled-reason";
import { PERMISSION_MATRIX_COLUMNS, grantKey } from "@/lib/permissions/catalog";
import type { RoleSettingsAccess } from "@/lib/roles/access";
import { showActionError } from "@/lib/show-action-error";

export interface PermissionGroupData {
  id: string;
  name: string;
  description: string | null;
  grants: { resource: string; action: string }[];
}

export function PermissionMatrix({
  settingsAccess,
  permissionGroups,
}: {
  settingsAccess: RoleSettingsAccess;
  permissionGroups: PermissionGroupData[];
}) {
  const router = useRouter();
  const [createOpen, setCreateOpen] = useState(false);
  const [editingGroupId, setEditingGroupId] = useState<string | null>(null);
  const [pendingKey, setPendingKey] = useState<string | null>(null);
  // Optimistic overlay on top of server-provided grants, keyed by
  // `${permissionGroupId}:${resource}:${action}`; cleared once the server
  // state (revalidated via the action's revalidatePath) catches up.
  const [overrides, setOverrides] = useState<Map<string, boolean>>(new Map());

  function isGranted(groupId: string, resource: string, action: string) {
    const key = `${groupId}:${grantKey(resource, action)}`;
    const override = overrides.get(key);
    if (override !== undefined) {
      return override;
    }
    const group = permissionGroups.find(
      (candidate) => candidate.id === groupId,
    );
    return (
      group?.grants.some(
        (grant) => grant.resource === resource && grant.action === action,
      ) ?? false
    );
  }

  async function toggle(groupId: string, resource: string, action: string) {
    const key = `${groupId}:${grantKey(resource, action)}`;
    const nextValue = !isGranted(groupId, resource, action);
    setPendingKey(key);
    setOverrides((previous) => new Map(previous).set(key, nextValue));
    try {
      await setPermissionGrant({
        permissionGroupId: groupId,
        resource,
        action,
        enabled: nextValue,
      });
    } catch (error_) {
      setOverrides((previous) => new Map(previous).set(key, !nextValue));
      showActionError(error_);
      router.refresh();
    } finally {
      setPendingKey(null);
    }
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <p className="text-muted-foreground text-sm">
          Kolumny to grupy uprawnień, wiersze — konkretne zdolności zdefiniowane
          w kodzie.
        </p>
        <Dialog open={createOpen} onOpenChange={setCreateOpen}>
          <DialogTrigger asChild>
            <Button>
              <Plus />
              Dodaj grupę
            </Button>
          </DialogTrigger>
          <PermissionGroupForm
            settingsAccess={settingsAccess}
            onSaved={() => {
              setCreateOpen(false);
            }}
          />
        </Dialog>
      </div>
      {permissionGroups.length === 0 ? (
        <p className="text-muted-foreground rounded-md border border-dashed p-6 text-center text-sm">
          Brak grup uprawnień
        </p>
      ) : (
        <div className="overflow-x-auto rounded-md border">
          <table className="w-full border-collapse text-sm">
            <thead>
              <tr>
                <th className="border p-2 text-left font-medium">
                  Uprawnienie
                </th>
                {permissionGroups.map((group) => (
                  <th
                    key={group.id}
                    className="border p-2 text-center align-top"
                  >
                    <div className="font-medium">{group.name}</div>
                    {group.description === null ||
                    group.description === "" ? null : (
                      <div className="text-muted-foreground text-xs font-normal">
                        {group.description}
                      </div>
                    )}
                    <div className="mt-2 flex items-center justify-center gap-2">
                      <Dialog
                        open={editingGroupId === group.id}
                        onOpenChange={(open) => {
                          setEditingGroupId(open ? group.id : null);
                        }}
                      >
                        <DisabledReason
                          decision={settingsAccess.groups[group.id]?.update}
                        >
                          <DialogTrigger asChild>
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              aria-label={`Edytuj grupę ${group.name}`}
                              disabled={
                                !(
                                  settingsAccess.groups[group.id]?.update
                                    .allowed ?? false
                                )
                              }
                            >
                              <Pencil />
                            </Button>
                          </DialogTrigger>
                        </DisabledReason>
                        <PermissionGroupForm
                          settingsAccess={settingsAccess}
                          group={group}
                          onSaved={() => {
                            setEditingGroupId(null);
                          }}
                        />
                      </Dialog>
                      <DisabledReason
                        decision={settingsAccess.groups[group.id]?.remove}
                      >
                        <DeleteButton
                          disabled={
                            !(
                              settingsAccess.groups[group.id]?.remove.allowed ??
                              false
                            )
                          }
                          action={deletePermissionGroup.bind(null, group.id)}
                          confirmMessage={`Na pewno usunąć grupę "${group.name}"?`}
                          size="sm"
                          ariaLabel={`Usuń grupę ${group.name}`}
                        >
                          <span className="sr-only">Usuń grupę uprawnień</span>
                        </DeleteButton>
                      </DisabledReason>
                    </div>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {PERMISSION_MATRIX_COLUMNS.map((column) => (
                <tr key={grantKey(column.resource, column.action)}>
                  <td className="border p-2 align-middle font-medium whitespace-nowrap">
                    {column.resourceLabel}
                    <br />
                    <span className="text-muted-foreground font-normal">
                      {column.actionLabel}
                    </span>
                  </td>
                  {permissionGroups.map((group) => {
                    const key = `${group.id}:${grantKey(column.resource, column.action)}`;
                    return (
                      <td
                        key={key}
                        className="border p-2 text-center align-middle"
                      >
                        <Checkbox
                          className="mx-auto"
                          checked={isGranted(
                            group.id,
                            column.resource,
                            column.action,
                          )}
                          disabled={
                            pendingKey !== null ||
                            !(
                              settingsAccess.editableGrantKeys[
                                group.id
                              ]?.includes(
                                grantKey(column.resource, column.action),
                              ) ?? false
                            )
                          }
                          onCheckedChange={() =>
                            void toggle(
                              group.id,
                              column.resource,
                              column.action,
                            )
                          }
                          aria-label={`${group.name}: ${column.resourceLabel} · ${column.actionLabel}`}
                        />
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
