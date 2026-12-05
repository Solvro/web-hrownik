"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useId } from "react";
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
import { UnsavedChangesGuard } from "@/components/unsaved-changes-guard";
import { teamFormSchema } from "@/lib/schemas/projects";
import type { TeamFormInput, TeamFormValues } from "@/lib/schemas/projects";
import { showActionError } from "@/lib/show-action-error";

const emptyValues: TeamFormInput = {
  name: "",
  githubTeamSlug: "",
  discordRoleId: "",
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
  onSubmit: (values: TeamFormInput) => Promise<void>;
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
      await onSubmit({
        name: values.name,
        githubTeamSlug: values.githubTeamSlug ?? "",
        discordRoleId: values.discordRoleId ?? "",
      });
      form.reset(
        resetOnSuccess
          ? emptyValues
          : {
              name: values.name,
              githubTeamSlug: values.githubTeamSlug ?? "",
              discordRoleId: values.discordRoleId ?? "",
            },
      );
    } catch (error) {
      showActionError(error);
    }
  }

  return (
    <form
      noValidate
      onSubmit={(event) => void form.handleSubmit(handleSubmit)(event)}
    >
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
          <Controller
            name="githubTeamSlug"
            control={form.control}
            render={({ field, fieldState }) => (
              <Field data-invalid={fieldState.invalid}>
                <FieldLabel htmlFor={`${idPrefix}-${field.name}`}>
                  Identyfikator zespołu na GitHubie (opcjonalnie)
                </FieldLabel>
                <Input
                  {...field}
                  id={`${idPrefix}-${field.name}`}
                  placeholder="np. frontend-team"
                  aria-invalid={fieldState.invalid}
                />
                <FieldDescription>
                  Końcówka adresu zespołu:
                  github.com/orgs/…/teams/&lt;identyfikator&gt;. Nowi członkowie
                  zespołu zostaną automatycznie dodani do tego zespołu na
                  GitHubie. Obecnych członków trzeba dodać ręcznie.
                </FieldDescription>
                {fieldState.invalid ? (
                  <FieldError errors={[fieldState.error]} />
                ) : null}
              </Field>
            )}
          />
          <Controller
            name="discordRoleId"
            control={form.control}
            render={({ field, fieldState }) => (
              <Field data-invalid={fieldState.invalid}>
                <FieldLabel htmlFor={`${idPrefix}-${field.name}`}>
                  ID roli Discord (opcjonalnie)
                </FieldLabel>
                <Input
                  {...field}
                  id={`${idPrefix}-${field.name}`}
                  inputMode="numeric"
                  aria-invalid={fieldState.invalid}
                />
                <FieldDescription>
                  W ustawieniach serwera kliknij rolę prawym przyciskiem i
                  wybierz „Kopiuj ID roli”. Nowi członkowie zespołu
                  automatycznie dostaną tę rolę na Discordzie. Obecnym członkom
                  trzeba ją nadać ręcznie.
                </FieldDescription>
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
            {submitLabel}
          </Button>
        </div>
      </FieldGroup>
    </form>
  );
}
