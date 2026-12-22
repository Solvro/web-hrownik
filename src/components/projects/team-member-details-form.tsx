"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { Save } from "lucide-react";
import { useEffect } from "react";
import { Controller, useForm } from "react-hook-form";

import { Button } from "@/components/ui/button";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { handleFormSubmit } from "@/lib/form-submit";
import type { AssignmentDecisions } from "@/lib/roles/access";
import { teamMemberDetailsSchema } from "@/lib/schemas/projects";
import type { TeamMemberDetailsFormValues } from "@/lib/schemas/projects";
import { showActionError } from "@/lib/show-action-error";

export function TeamMemberDetailsForm({
  access,
  memberId,
  roleDefinitions,
  roleDefinitionId,
  joinedAt,
  leftAt,
  loadedVersion,
  projectStartedAt,
  projectEndedAt,
  firstCommitDate,
  disabled = false,
  onSubmit,
}: {
  access: AssignmentDecisions;
  memberId: string;
  roleDefinitions: { id: string; name: string }[];
  roleDefinitionId: string;
  joinedAt: string;
  leftAt: string;
  /** `membershipVersion` of the shown row. */
  loadedVersion: string;
  projectStartedAt?: string;
  projectEndedAt?: string;
  firstCommitDate?: string;
  disabled?: boolean;
  onSubmit: (values: TeamMemberDetailsFormValues) => Promise<boolean>;
}) {
  const form = useForm<TeamMemberDetailsFormValues>({
    resolver: zodResolver(teamMemberDetailsSchema),
    defaultValues: {
      roleDefinitionId,
      joinedAt,
      leftAt,
      loadedVersion,
    },
  });

  useEffect(() => {
    form.reset({
      roleDefinitionId,
      joinedAt,
      leftAt,
      loadedVersion,
    });
  }, [form, joinedAt, leftAt, loadedVersion, roleDefinitionId]);

  async function submit(values: TeamMemberDetailsFormValues) {
    const saved = await onSubmit(values);
    if (saved) {
      form.reset(values);
    }
  }

  const submitting = disabled || form.formState.isSubmitting;
  const joinedFieldId = `team-member-${memberId}-joinedAt`;
  const leftFieldId = `team-member-${memberId}-leftAt`;

  return (
    <form
      noValidate
      onSubmit={handleFormSubmit(form, submit)}
      className="flex min-w-0 flex-1 flex-wrap items-end justify-end gap-2"
    >
      <FieldGroup className="flex-row flex-wrap items-end gap-2">
        <Controller
          name="roleDefinitionId"
          control={form.control}
          render={({ field, fieldState }) => (
            <Field data-invalid={fieldState.invalid} className="w-44">
              <FieldLabel htmlFor={`${joinedFieldId}-role`}>Rola</FieldLabel>
              <Select
                value={field.value}
                onValueChange={field.onChange}
                disabled={submitting || !access.change.allowed}
              >
                <SelectTrigger
                  id={`${joinedFieldId}-role`}
                  className="w-full"
                  aria-invalid={fieldState.invalid}
                >
                  <SelectValue placeholder="Wybierz rolę" />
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
        <Controller
          name="joinedAt"
          control={form.control}
          render={({ field, fieldState }) => (
            <Field data-invalid={fieldState.invalid} className="w-40">
              <FieldLabel htmlFor={joinedFieldId}>Data dołączenia</FieldLabel>
              <Input
                {...field}
                disabled={submitting || !access.startDate.allowed}
                id={joinedFieldId}
                type="date"
                aria-invalid={fieldState.invalid}
              />
              {firstCommitDate === undefined ? null : (
                <button
                  type="button"
                  className="text-muted-foreground hover:text-foreground cursor-pointer text-left text-[10px] underline underline-offset-2"
                  disabled={submitting || !access.startDate.allowed}
                  onClick={() => {
                    form.setValue("joinedAt", firstCommitDate, {
                      shouldDirty: true,
                      shouldValidate: true,
                    });
                  }}
                >
                  Pierwszy commit: {firstCommitDate}
                </button>
              )}
              {fieldState.invalid ? (
                <FieldError errors={[fieldState.error]} />
              ) : null}
              {projectStartedAt === undefined &&
              projectEndedAt === undefined ? null : (
                <FieldDescription>
                  Zakres projektu: {projectStartedAt ?? "brak początku"} –{" "}
                  {projectEndedAt ?? "obecnie"}
                </FieldDescription>
              )}
            </Field>
          )}
        />
        <Controller
          name="leftAt"
          control={form.control}
          render={({ field, fieldState }) => (
            <Field data-invalid={fieldState.invalid} className="w-40">
              <FieldLabel htmlFor={leftFieldId}>Data zakończenia</FieldLabel>
              <Input
                {...field}
                value={field.value ?? ""}
                onChange={(event) => {
                  if (event.target.value === "" && !access.reactivate.allowed) {
                    showActionError(new Error(access.reactivate.reason));
                    return;
                  }
                  field.onChange(event);
                }}
                disabled={submitting || !access.end.allowed}
                id={leftFieldId}
                type="date"
                aria-invalid={fieldState.invalid}
              />
              {fieldState.invalid ? (
                <FieldError errors={[fieldState.error]} />
              ) : null}
            </Field>
          )}
        />
      </FieldGroup>
      <Button type="submit" size="sm" disabled={submitting}>
        <Save aria-hidden="true" data-icon="inline-start" />
        Zapisz
      </Button>
    </form>
  );
}
