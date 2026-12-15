"use client";

import type { ReactNode } from "react";

import type { PermissionGroupData } from "@/components/settings/permission-matrix";
import { PermissionMatrix } from "@/components/settings/permission-matrix";
import type { RoleDefinitionData } from "@/components/settings/role-form";
import { RoleList } from "@/components/settings/role-list";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { RoleSettingsAccess } from "@/lib/roles/access";

export function RolesPermissionsTabs({
  settingsAccess,
  roleDefinitions,
  permissionGroups,
  accessCards,
}: {
  settingsAccess: RoleSettingsAccess;
  roleDefinitions: RoleDefinitionData[];
  permissionGroups: PermissionGroupData[];
  /** „Dostępy" per role id, rendered in the role's edit dialog. */
  accessCards?: Record<string, ReactNode>;
}) {
  const permissionGroupOptions = permissionGroups.map((group) => ({
    id: group.id,
    name: group.name,
  }));

  return (
    <Tabs defaultValue="roles">
      <TabsList>
        <TabsTrigger value="roles">Role</TabsTrigger>
        <TabsTrigger value="permission-groups">Grupy uprawnień</TabsTrigger>
      </TabsList>
      <TabsContent value="roles">
        <RoleList
          settingsAccess={settingsAccess}
          roles={roleDefinitions}
          accessCards={accessCards}
          permissionGroups={permissionGroupOptions}
        />
      </TabsContent>
      <TabsContent value="permission-groups">
        <PermissionMatrix
          settingsAccess={settingsAccess}
          permissionGroups={permissionGroups}
        />
      </TabsContent>
    </Tabs>
  );
}
