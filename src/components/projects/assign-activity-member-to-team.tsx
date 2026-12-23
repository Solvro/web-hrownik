"use client";
import { zodResolver } from "@hookform/resolvers/zod";
import { Plus, UserPlus, X } from "lucide-react";
import { useState } from "react";
import { Controller, useForm } from "react-hook-form";
import type * as z from "zod";

import {
  assignProjectMemberToTeam,
  previewAssignProjectMemberToTeam,
} from "@/actions/projects";
import { useAccessConfirmedSubmit } from "@/components/access/use-access-confirmed-submit";
import { Button } from "@/components/ui/button";
import { Field, FieldError } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { handleFormSubmit } from "@/lib/form-submit";
import { refusalMessage } from "@/lib/operation-error";
import { TEAM_NAME_TAKEN_MESSAGE } from "@/lib/projects/messages";
import type { RoleAssignmentAccess } from "@/lib/roles/access";
import { allowedRoleIds } from "@/lib/roles/access";
import { assignProjectMemberToTeamFormSchema } from "@/lib/schemas/projects";
import { showActionError } from "@/lib/show-action-error";

type FormValues = z.infer<typeof assignProjectMemberToTeamFormSchema>;

export function AssignActivityMemberToTeam({
  assignmentAccess,
  projectId,
  memberId,
  teams,
  roleDefinitions,
}: {
  assignmentAccess: RoleAssignmentAccess;
  projectId: string;
  memberId: string;
  teams: { id: string; name: string }[];
  roleDefinitions: { id: string; name: string }[];
}) {
  const [open, setOpen] = useState(false);
  const confirmAccess = useAccessConfirmedSubmit();
  const form = useForm<FormValues>({
    resolver: zodResolver(assignProjectMemberToTeamFormSchema),
    defaultValues: {
      teamId: teams[0]?.id ?? "new",
      newTeamName: "",
      roleDefinitionId:
        roleDefinitions.find((role) =>
          allowedRoleIds(assignmentAccess, memberId).includes(role.id),
        )?.id ?? "",
    },
  });
  const teamId = form.watch("teamId");

  async function onSubmit(values: FormValues) {
    try {
      const input = {
        projectId,
        memberId,
        teamId: values.teamId,
        newTeamName: values.newTeamName,
        roleDefinitionId: values.roleDefinitionId,
      };
      const saved = await confirmAccess.run({
        preview: async () => previewAssignProjectMemberToTeam(input),
        commit: async (approved) => assignProjectMemberToTeam(input, approved),
      });
      if (saved === null) {
        return;
      }
      form.reset();
      setOpen(false);
    } catch (error) {
      // A name clash belongs next to the field.
      if (refusalMessage(error) === TEAM_NAME_TAKEN_MESSAGE) {
        form.setError("newTeamName", { message: TEAM_NAME_TAKEN_MESSAGE });
        return;
      }
      showActionError(error);
    }
  }

  if (!open) {
    return (
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="h-6 shrink-0 px-2"
        onClick={() => {
          setOpen(true);
        }}
      >
        <UserPlus />
        Dodaj do zespołu
      </Button>
    );
  }

  return (
    <form
      onSubmit={handleFormSubmit(form, onSubmit)}
      noValidate
      className="bg-muted/40 flex flex-wrap items-start gap-2 rounded-md border p-2"
    >
      {confirmAccess.dialog}
      <Controller
        name="teamId"
        control={form.control}
        render={({ field }) => (
          <Select value={field.value} onValueChange={field.onChange}>
            <SelectTrigger className="h-8 w-40" aria-label="Zespół">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {teams.map((team) => (
                <SelectItem key={team.id} value={team.id}>
                  {team.name}
                </SelectItem>
              ))}
              <SelectItem value="new">nowy zespół</SelectItem>
            </SelectContent>
          </Select>
        )}
      />
      {teamId === "new" ? (
        <Controller
          name="newTeamName"
          control={form.control}
          render={({ field, fieldState }) => (
            <Field data-invalid={fieldState.invalid} className="gap-1">
              <Input
                {...field}
                aria-invalid={fieldState.invalid}
                placeholder="Nazwa zespołu"
                aria-label="Nazwa nowego zespołu"
                className="h-8 w-36"
              />
              {fieldState.invalid ? (
                <FieldError errors={[fieldState.error]} />
              ) : null}
            </Field>
          )}
        />
      ) : null}
      <Controller
        name="roleDefinitionId"
        control={form.control}
        render={({ field, fieldState }) => (
          <Field data-invalid={fieldState.invalid} className="gap-1">
            <Select value={field.value} onValueChange={field.onChange}>
              <SelectTrigger
                ref={field.ref}
                onBlur={field.onBlur}
                aria-invalid={fieldState.invalid}
                aria-label="Rola"
                className="h-8 w-36"
              >
                <SelectValue placeholder="Rola" />
              </SelectTrigger>
              <SelectContent>
                {roleDefinitions
                  .filter((role) =>
                    allowedRoleIds(assignmentAccess, memberId).includes(
                      role.id,
                    ),
                  )
                  .map((role) => (
                    <SelectItem key={role.id} value={role.id}>
                      {role.name}
                    </SelectItem>
                  ))}
              </SelectContent>
            </Select>
            {fieldState.invalid ? (
              <FieldError errors={[fieldState.error]} />
            ) : null}
          </Field>
        )}
      />
      <Button
        type="submit"
        size="sm"
        className="h-8"
        disabled={form.formState.isSubmitting}
      >
        <Plus />
        Dodaj
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="h-8"
        onClick={() => {
          setOpen(false);
        }}
      >
        <X aria-hidden="true" data-icon="inline-start" />
        Anuluj
      </Button>
    </form>
  );
}
