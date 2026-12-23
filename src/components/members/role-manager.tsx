"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { CircleStop, Plus } from "lucide-react";
import { useState } from "react";
import { Controller, useForm } from "react-hook-form";
import * as z from "zod";

import {
  assignRole,
  endRoleAssignment,
  previewAssignRole,
  previewEndRoleAssignment,
} from "@/actions/roles";
import { useAccessConfirmedSubmit } from "@/components/access/use-access-confirmed-submit";
import { Button } from "@/components/ui/button";
import { handleFormSubmit } from "@/lib/form-submit";
import type { RoleAssignmentDraft } from "@/lib/schemas/roles";
import { roleAssignmentDraftSchema } from "@/lib/schemas/roles";
import { showActionError } from "@/lib/show-action-error";

import type { RoleDefinitionOption } from "./role-picker-fields";
import { RolePickerFields } from "./role-picker-fields";

interface ActiveRole {
  id: string;
  roleDefinitionName: string;
  targetLabel: string | null;
}

const roleManagerFormSchema = z.object({ draft: roleAssignmentDraftSchema });
type RoleManagerFormInput = z.input<typeof roleManagerFormSchema>;
type RoleManagerFormValues = z.infer<typeof roleManagerFormSchema>;
const emptyValues = {
  roleDefinitionId: "",
  startedAt: "",
  endedAt: "",
};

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
  const form = useForm<RoleManagerFormInput, unknown, RoleManagerFormValues>({
    resolver: zodResolver(roleManagerFormSchema),
    defaultValues: { draft: emptyValues },
  });
  const [pending, setPending] = useState(false);
  const confirmAccess = useAccessConfirmedSubmit();

  async function handleAssign({ draft }: { draft: RoleAssignmentDraft }) {
    setPending(true);
    try {
      const saved = await confirmAccess.run({
        preview: async () => previewAssignRole(memberId, draft),
        commit: async (approved) => assignRole(memberId, draft, approved),
      });
      if (saved !== null) {
        form.reset({ draft: emptyValues });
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
      <form
        noValidate
        onSubmit={handleFormSubmit(form, handleAssign)}
        className="flex flex-wrap items-start gap-2"
      >
        <Controller
          name="draft"
          control={form.control}
          render={({ field }) => (
            <RolePickerFields
              roleDefinitions={roleDefinitions}
              boardTerms={boardTerms}
              sections={sections}
              value={field.value}
              errors={form.formState.errors.draft}
              onChange={field.onChange}
            />
          )}
        />
        <Button
          type="submit"
          size="sm"
          disabled={pending || form.formState.isSubmitting}
        >
          <Plus aria-hidden="true" data-icon="inline-start" />
          Dodaj
        </Button>
      </form>
    </div>
  );
}
