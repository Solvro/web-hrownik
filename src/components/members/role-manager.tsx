"use client";
import { CircleStop, Plus } from "lucide-react";
import { useState } from "react";

import {
  assignRole,
  endRoleAssignment,
  previewAssignRole,
  previewEndRoleAssignment,
} from "@/actions/roles";
import { useAccessConfirmedSubmit } from "@/components/access/use-access-confirmed-submit";
import { Button } from "@/components/ui/button";
import type { RoleAssignmentDraft } from "@/lib/schemas/roles";
import { showActionError } from "@/lib/show-action-error";

import type { RoleDefinitionOption } from "./role-picker-fields";
import { RolePickerFields } from "./role-picker-fields";

interface ActiveRole {
  id: string;
  roleDefinitionName: string;
  targetLabel: string | null;
}

export function RoleManager({
  memberId,
  activeRoles,
  roleDefinitions,
  boardTerms,
  sections,
}: {
  memberId: string;
  activeRoles: ActiveRole[];
  roleDefinitions: RoleDefinitionOption[];
  boardTerms: { id: string; name: string }[];
  sections: { id: string; name: string }[];
}) {
  const [draft, setDraft] = useState<RoleAssignmentDraft>({
    roleDefinitionId: "",
  });
  const [pending, setPending] = useState(false);
  const confirmAccess = useAccessConfirmedSubmit();

  async function handleAssign() {
    if (draft.roleDefinitionId === "") {
      return;
    }
    setPending(true);
    try {
      const saved = await confirmAccess.run({
        preview: async () => previewAssignRole(memberId, draft),
        commit: async (approved) => assignRole(memberId, draft, approved),
      });
      if (saved !== null) {
        setDraft({ roleDefinitionId: "" });
      }
    } catch (error_) {
      showActionError(error_);
    } finally {
      setPending(false);
    }
  }

  async function handleEnd(roleAssignmentId: string) {
    setPending(true);
    try {
      await confirmAccess.run({
        preview: async () => previewEndRoleAssignment(roleAssignmentId),
        commit: async (approved) =>
          endRoleAssignment(roleAssignmentId, approved),
        confirmLabel: "Zakończ rolę",
      });
    } catch (error_) {
      showActionError(error_);
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="space-y-2">
      {confirmAccess.dialog}
      <ul className="divide-y rounded-md border">
        {activeRoles.map((role) => (
          <li
            key={role.id}
            className="flex items-center justify-between p-2 text-sm"
          >
            <span>
              {role.roleDefinitionName}
              {role.targetLabel === null ? "" : ` — ${role.targetLabel}`}
            </span>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={pending}
              onClick={() => void handleEnd(role.id)}
            >
              <CircleStop aria-hidden="true" data-icon="inline-start" />
              Zakończ
            </Button>
          </li>
        ))}
        {activeRoles.length === 0 ? (
          <li className="text-muted-foreground p-2 text-sm">
            Brak aktywnych ról
          </li>
        ) : null}
      </ul>
      <div className="flex gap-2">
        <RolePickerFields
          roleDefinitions={roleDefinitions}
          boardTerms={boardTerms}
          sections={sections}
          value={draft}
          onChange={setDraft}
        />
        <Button
          type="button"
          size="sm"
          disabled={pending || draft.roleDefinitionId === ""}
          onClick={() => void handleAssign()}
        >
          <Plus aria-hidden="true" data-icon="inline-start" />
          Dodaj
        </Button>
      </div>
    </div>
  );
}
