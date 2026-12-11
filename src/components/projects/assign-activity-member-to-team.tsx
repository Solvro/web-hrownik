"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { Plus, UserPlus, X } from "lucide-react";
import { useState } from "react";
import { Controller, useForm } from "react-hook-form";
import * as z from "zod";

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
import { showActionError } from "@/lib/show-action-error";

const formSchema = z.object({
  teamId: z.string().trim().min(1),
  newTeamName: z.string().trim(),
  roleDefinitionId: z.string().trim().min(1, "Wybierz rolę"),
});

type FormValues = z.infer<typeof formSchema>;

export function AssignActivityMemberToTeam({
  projectId,
  memberId,
  teams,
  roleDefinitions,
}: {
  projectId: string;
  memberId: string;
  teams: { id: string; name: string }[];
  roleDefinitions: { id: string; name: string }[];
}) {
  const [open, setOpen] = useState(false);
  const confirmAccess = useAccessConfirmedSubmit();
  const form = useForm<FormValues>({
    resolver: zodResolver(formSchema),
    defaultValues: {
      teamId: teams[0]?.id ?? "new",
      newTeamName: "",
      roleDefinitionId: roleDefinitions[0]?.id ?? "",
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
      onSubmit={(event) => void form.handleSubmit(onSubmit)(event)}
      noValidate
      className="bg-muted/40 flex flex-wrap items-start gap-2 rounded-md border p-2"
    >
      {confirmAccess.dialog}
      <Controller
        name="teamId"
        control={form.control}
        render={({ field }) => (
          <Select value={field.value} onValueChange={field.onChange}>
            <SelectTrigger className="h-8 w-40">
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
              <SelectTrigger className="h-8 w-36">
                <SelectValue placeholder="Rola" />
              </SelectTrigger>
              <SelectContent>
                {roleDefinitions.map((role) => (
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
