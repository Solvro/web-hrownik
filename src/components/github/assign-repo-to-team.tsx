"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { Link2 } from "lucide-react";
import { useState } from "react";
import { Controller, useForm } from "react-hook-form";

import { assignRepoToTeam, previewAssignRepoToTeam } from "@/actions/projects";
import { useAccessConfirmedSubmit } from "@/components/access/use-access-confirmed-submit";
import { Button } from "@/components/ui/button";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { handleFormSubmit } from "@/lib/form-submit";
import type { AssignRepoToTeamFormValues } from "@/lib/schemas/github";
import {
  assignRepoToTeamFormSchema,
  teamRepositoryPermissionLabels,
  teamRepositoryPermissionOptions,
} from "@/lib/schemas/github";

export function AssignRepoToTeam({
  repoId,
  teams,
}: {
  repoId: string;
  repoFullName: string;
  projectId: string;
  projectName: string;
  teams: { id: string; name: string }[];
}) {
  const form = useForm<AssignRepoToTeamFormValues>({
    resolver: zodResolver(assignRepoToTeamFormSchema),
    defaultValues: { teamId: teams[0]?.id ?? "", permission: "push" },
  });
  const confirmAccess = useAccessConfirmedSubmit();
  const [assigned, setAssigned] = useState(false);

  async function handleAssign({
    teamId,
    permission,
  }: AssignRepoToTeamFormValues) {
    const saved = await confirmAccess.run({
      preview: async () => previewAssignRepoToTeam(repoId, teamId, permission),
      commit: async (approved) =>
        assignRepoToTeam(repoId, teamId, permission, approved),
    });
    if (saved !== null) {
      setAssigned(true);
    }
  }

  if (assigned) {
    return <span className="text-muted-foreground text-xs">Przypisano</span>;
  }

  return (
    <form
      noValidate
      onSubmit={handleFormSubmit(form, handleAssign)}
      className="flex items-start gap-2"
    >
      {confirmAccess.dialog}
      <Controller
        name="teamId"
        control={form.control}
        render={({ field, fieldState }) => (
          <Field data-invalid={fieldState.invalid} className="gap-1">
            <FieldLabel className="sr-only" htmlFor={`repo-${repoId}-team`}>
              Zespół
            </FieldLabel>
            <Select value={field.value} onValueChange={field.onChange}>
              <SelectTrigger
                ref={field.ref}
                onBlur={field.onBlur}
                id={`repo-${repoId}-team`}
                className="h-8 w-44"
                aria-invalid={fieldState.invalid}
              >
                <SelectValue placeholder="Wybierz zespół" />
              </SelectTrigger>
              <SelectContent>
                {teams.map((team) => (
                  <SelectItem key={team.id} value={team.id}>
                    {team.name}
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
      <Controller
        name="permission"
        control={form.control}
        render={({ field, fieldState }) => (
          <Field data-invalid={fieldState.invalid} className="gap-1">
            <FieldLabel
              className="sr-only"
              htmlFor={`repo-${repoId}-permission`}
            >
              Uprawnienie
            </FieldLabel>
            <Select value={field.value} onValueChange={field.onChange}>
              <SelectTrigger
                ref={field.ref}
                onBlur={field.onBlur}
                id={`repo-${repoId}-permission`}
                className="h-8 w-44"
                aria-invalid={fieldState.invalid}
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {teamRepositoryPermissionOptions.map((option) => (
                  <SelectItem key={option} value={option}>
                    {teamRepositoryPermissionLabels[option]}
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
        <Link2 aria-hidden="true" data-icon="inline-start" />
        Przypisz
      </Button>
    </form>
  );
}
