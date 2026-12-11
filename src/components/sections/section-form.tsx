"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { Save, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { Controller, useForm } from "react-hook-form";

import { createSection, updateSection } from "@/actions/sections";
import { Button } from "@/components/ui/button";
import {
  Field,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { UnsavedChangesGuard } from "@/components/unsaved-changes-guard";
import type { SectionFormValues } from "@/lib/schemas/sections";
import { sectionFormSchema } from "@/lib/schemas/sections";
import { showActionError } from "@/lib/show-action-error";

export function SectionForm({
  mode,
  sectionId,
  onCreated,
  defaultValues,
}: {
  mode: "create" | "edit";
  sectionId?: string;
  onCreated?: () => void;
  defaultValues?: SectionFormValues;
}) {
  const router = useRouter();

  const form = useForm<SectionFormValues>({
    resolver: zodResolver(sectionFormSchema),
    defaultValues: defaultValues ?? { name: "", description: "" },
  });
  const hasUnsavedChanges =
    form.formState.isDirty && !form.formState.isSubmitting;

  async function onSubmit(values: SectionFormValues) {
    try {
      if (mode === "create") {
        await createSection(values);
        form.reset();
        onCreated?.();
      } else if (sectionId !== undefined) {
        await updateSection(sectionId, values);
      }
    } catch (error) {
      if (
        typeof error === "object" &&
        error !== null &&
        "digest" in error &&
        typeof error.digest === "string" &&
        error.digest.startsWith("NEXT_REDIRECT")
      ) {
        throw error;
      }
      showActionError(error);
    }
  }

  return (
    <form
      onSubmit={(event) => void form.handleSubmit(onSubmit)(event)}
      noValidate
      className="max-w-2xl"
    >
      <UnsavedChangesGuard when={hasUnsavedChanges} />
      <FieldGroup>
        <Controller
          name="name"
          control={form.control}
          render={({ field, fieldState }) => (
            <Field data-invalid={fieldState.invalid}>
              <FieldLabel htmlFor={field.name}>Nazwa</FieldLabel>
              <Input
                {...field}
                id={field.name}
                aria-invalid={fieldState.invalid}
              />
              {fieldState.invalid ? (
                <FieldError errors={[fieldState.error]} />
              ) : null}
            </Field>
          )}
        />
        <Controller
          name="description"
          control={form.control}
          render={({ field, fieldState }) => (
            <Field data-invalid={fieldState.invalid}>
              <FieldLabel htmlFor={field.name}>Opis</FieldLabel>
              <Input
                {...field}
                id={field.name}
                aria-invalid={fieldState.invalid}
              />
              {fieldState.invalid ? (
                <FieldError errors={[fieldState.error]} />
              ) : null}
            </Field>
          )}
        />
        <div className="flex gap-2">
          <Button type="submit" disabled={form.formState.isSubmitting}>
            <Save />
            {mode === "create" ? "Utwórz sekcję" : "Zapisz"}
          </Button>
          {mode === "edit" ? (
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                router.back();
              }}
            >
              <X aria-hidden="true" data-icon="inline-start" />
              Anuluj
            </Button>
          ) : null}
        </div>
      </FieldGroup>
    </form>
  );
}
