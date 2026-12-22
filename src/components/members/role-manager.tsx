"use client";
import { zodResolver } from "@hookform/resolvers/zod";
import { CircleStop, Plus } from "lucide-react";
import { useRouter } from "next/navigation";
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
import { DisabledReason } from "@/components/ui/disabled-reason";
import type { OperationDecision } from "@/lib/authorization/decisions";
import { handleFormSubmit } from "@/lib/form-submit";
import { refusalMessage } from "@/lib/operation-error";
import type { RoleAssignmentAccess } from "@/lib/roles/access";
import { allowedRoleIds, assignmentDecisions } from "@/lib/roles/access";
import { ROLE_ALREADY_HELD_MESSAGE } from "@/lib/roles/messages";
import type { RoleAssignmentDraft } from "@/lib/schemas/roles";
import {
  missingRoleTarget,
  roleAssignmentDraftSchema,
} from "@/lib/schemas/roles";
import { showActionError } from "@/lib/show-action-error";

import type { RoleDefinitionOption } from "./role-picker-fields";
import { RolePickerFields } from "./role-picker-fields";

interface ActiveRole {
  id: string;
  roleDefinitionId: string;
  boardTermId: string | null;
  roleDefinitionName: string;
  targetLabel: string | null;
}

/** Points at a missing section or board term next to the field. */
function roleManagerFormSchema(roleDefinitions: RoleDefinitionOption[]) {
  const scopeById = new Map(
    roleDefinitions.map((role) => [role.id, role.scope]),
  );
  return z
    .object({ draft: roleAssignmentDraftSchema })
    .superRefine(({ draft }, context) => {
      const missing = missingRoleTarget(
        scopeById.get(draft.roleDefinitionId),
        draft,
      );
      if (missing !== null) {
        context.addIssue({
          code: "custom",
          path: ["draft", missing.field],
          message: missing.message,
        });
      }
    });
}
type RoleManagerFormInput = z.input<ReturnType<typeof roleManagerFormSchema>>;
type RoleManagerFormValues = z.infer<ReturnType<typeof roleManagerFormSchema>>;
const emptyValues = {
  roleDefinitionId: "",
  startedAt: "",
  endedAt: "",
};

export function RoleManager({
  assignmentAccess,
  memberAccess,
  memberId,
  activeRoles,
  roleDefinitions,
  boardTerms,
  sections,
}: {
  assignmentAccess: RoleAssignmentAccess;
  /** Refused for a person with higher permissions than the viewer's. */
  memberAccess: OperationDecision;
  memberId: string;
  activeRoles: ActiveRole[];
  roleDefinitions: RoleDefinitionOption[];
  boardTerms: { id: string; name: string }[];
  sections: { id: string; name: string }[];
}) {
  const router = useRouter();
  const form = useForm<RoleManagerFormInput, unknown, RoleManagerFormValues>({
    resolver: zodResolver(roleManagerFormSchema(roleDefinitions)),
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
      // A role the person already holds belongs next to the role field.
      if (refusalMessage(error_) === ROLE_ALREADY_HELD_MESSAGE) {
        form.setError("draft.roleDefinitionId", {
          message: ROLE_ALREADY_HELD_MESSAGE,
        });
        return;
      }
      showActionError(error_);
      router.refresh();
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
      router.refresh();
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="space-y-2">
      {confirmAccess.dialog}
      <ul className="divide-y rounded-md border">
        {activeRoles.map((role) => {
          const end = memberAccess.allowed
            ? assignmentDecisions(assignmentAccess, { ...role, memberId }).end
            : memberAccess;
          return (
            <li
              key={role.id}
              className="flex items-center justify-between p-2 text-sm"
            >
              <span>
                {role.roleDefinitionName}
                {role.targetLabel === null ? "" : ` — ${role.targetLabel}`}
              </span>
              <DisabledReason decision={end}>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={pending || !end.allowed}
                  onClick={() => void handleEnd(role.id)}
                >
                  <CircleStop aria-hidden="true" data-icon="inline-start" />
                  Zakończ
                </Button>
              </DisabledReason>
            </li>
          );
        })}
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
        <fieldset className="contents" disabled={!memberAccess.allowed}>
          <Controller
            name="draft"
            control={form.control}
            render={({ field }) => (
              <RolePickerFields
                roleDefinitions={roleDefinitions}
                allowedRoleIds={allowedRoleIds(assignmentAccess, memberId)}
                boardTerms={boardTerms.filter((term) =>
                  assignmentAccess.availableTermIds.includes(term.id),
                )}
                sections={sections}
                value={field.value}
                errors={form.formState.errors.draft}
                onChange={field.onChange}
              />
            )}
          />
        </fieldset>
        <DisabledReason decision={memberAccess}>
          <Button
            type="submit"
            size="sm"
            disabled={
              !memberAccess.allowed || pending || form.formState.isSubmitting
            }
          >
            <Plus aria-hidden="true" data-icon="inline-start" />
            Dodaj
          </Button>
        </DisabledReason>
      </form>
    </div>
  );
}
