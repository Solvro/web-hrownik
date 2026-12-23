"use client";
import { zodResolver } from "@hookform/resolvers/zod";
import { Save } from "lucide-react";
import { useId } from "react";
import { Controller, useForm } from "react-hook-form";

import { Button } from "@/components/ui/button";
import {
  Field,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { UnsavedChangesGuard } from "@/components/unsaved-changes-guard";
import { handleFormSubmit } from "@/lib/form-submit";
import { refusalMessage } from "@/lib/operation-error";
import { TEAM_NAME_TAKEN_MESSAGE } from "@/lib/projects/messages";
import { teamFormSchema } from "@/lib/schemas/projects";
import type { TeamFormInput, TeamFormValues } from "@/lib/schemas/projects";
import { showActionError } from "@/lib/show-action-error";

const emptyValues: TeamFormInput = {
  name: "",
};

export function TeamForm({
  defaultValues = emptyValues,
  submitLabel,
  resetOnSuccess = false,
  onSubmit,
}: {
  defaultValues?: TeamFormInput;
  submitLabel: string;
  resetOnSuccess?: boolean;
  /** Resolving to `false` means nothing was saved (the user backed out). */
  onSubmit: (values: TeamFormInput) => Promise<unknown>;
}) {
  const form = useForm<TeamFormInput, unknown, TeamFormValues>({
    resolver: zodResolver(teamFormSchema),
    defaultValues,
  });

  const idPrefix = useId();
  const hasUnsavedChanges =
    !resetOnSuccess && form.formState.isDirty && !form.formState.isSubmitting;

  async function handleSubmit(values: TeamFormValues) {
    try {
      if ((await onSubmit({ name: values.name })) === false) {
        return;
      }
      form.reset(resetOnSuccess ? emptyValues : { name: values.name });
    } catch (error) {
      // A name clash belongs next to the field.
      if (refusalMessage(error) === TEAM_NAME_TAKEN_MESSAGE) {
        form.setError("name", { message: TEAM_NAME_TAKEN_MESSAGE });
        return;
      }
      showActionError(error);
    }
  }

  return (
    <form noValidate onSubmit={handleFormSubmit(form, handleSubmit)}>
      <UnsavedChangesGuard when={hasUnsavedChanges} />
      <FieldGroup className="gap-3">
        <div className="grid gap-3 sm:grid-cols-3">
          <Controller
            name="name"
            control={form.control}
            render={({ field, fieldState }) => (
              <Field data-invalid={fieldState.invalid}>
                <FieldLabel htmlFor={`${idPrefix}-${field.name}`}>
                  Nazwa zespołu
                </FieldLabel>
                <Input
                  {...field}
                  id={`${idPrefix}-${field.name}`}
                  placeholder="np. frontend"
                  aria-invalid={fieldState.invalid}
                />
                {fieldState.invalid ? (
                  <FieldError errors={[fieldState.error]} />
                ) : null}
              </Field>
            )}
          />
        </div>
        <div>
          <Button
            type="submit"
            size="sm"
            variant="outline"
            disabled={form.formState.isSubmitting}
          >
            <Save aria-hidden="true" data-icon="inline-start" />

            {submitLabel}
          </Button>
        </div>
      </FieldGroup>
    </form>
  );
}
