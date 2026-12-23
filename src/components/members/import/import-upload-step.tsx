"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { ArrowRight, FileSpreadsheet, Sparkles, Upload } from "lucide-react";
import { useEffect } from "react";
import { Controller, useForm, useWatch } from "react-hook-form";
import type * as z from "zod";

import { Button } from "@/components/ui/button";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { handleFormSubmit } from "@/lib/form-submit";
import type { RecruitmentUploadValues } from "@/lib/schemas/member-import";
import { recruitmentUploadSchema } from "@/lib/schemas/member-import";
import { showActionError } from "@/lib/show-action-error";
import { cn } from "@/lib/utils";

export type RecruitmentUpload = RecruitmentUploadValues;

export function ImportUploadStep({
  defaultValues,
  suggestedEdition,
  onValuesChange,
  onUpload,
}: {
  defaultValues: { edition: string; joinedAt: string };
  suggestedEdition: string;
  /** Edition and date as typed, to restore them after a refresh. */
  onValuesChange: (values: { edition: string; joinedAt: string }) => void;
  onUpload: (upload: RecruitmentUpload) => Promise<string | null>;
}) {
  const form = useForm<
    z.input<typeof recruitmentUploadSchema>,
    unknown,
    RecruitmentUploadValues
  >({
    resolver: zodResolver(recruitmentUploadSchema),
    defaultValues,
  });
  const file = useWatch({ control: form.control, name: "file" });

  useEffect(() => {
    const subscription = form.watch((values, { name }) => {
      if (name === "edition" || name === "joinedAt") {
        onValuesChange({
          edition: values.edition ?? "",
          joinedAt: values.joinedAt ?? "",
        });
      }
    });
    return () => {
      subscription.unsubscribe();
    };
  }, [form, onValuesChange]);

  async function onSubmit(values: RecruitmentUploadValues) {
    try {
      const error = await onUpload(values);
      if (error !== null) {
        form.setError("root", { message: error });
      }
    } catch (error) {
      showActionError(error);
    }
  }

  return (
    <form
      onSubmit={handleFormSubmit(form, onSubmit)}
      noValidate
      className="max-w-2xl"
    >
      <FieldGroup>
        <Controller
          name="file"
          control={form.control}
          render={({ field: { onChange, name }, fieldState }) => (
            <Field data-invalid={fieldState.invalid}>
              <FieldLabel htmlFor={name}>Eksport z Eventownika</FieldLabel>
              <div
                className={cn(
                  "hover:bg-muted/50 focus-within:ring-ring/50 relative flex items-center gap-3 rounded-lg border border-dashed px-4 py-5 transition-colors focus-within:ring-[3px]",
                  file instanceof File && "border-primary/50 bg-primary/5",
                  fieldState.invalid && "border-destructive",
                )}
              >
                <span className="bg-muted text-muted-foreground flex size-10 shrink-0 items-center justify-center rounded-md">
                  {file instanceof File ? (
                    <FileSpreadsheet className="text-primary size-5" />
                  ) : (
                    <Upload className="size-5" />
                  )}
                </span>
                <div className="min-w-0 text-sm">
                  <p className="truncate font-medium">
                    {file instanceof File
                      ? file.name
                      : "Wybierz plik albo przeciągnij go tutaj"}
                  </p>
                  <p className="text-muted-foreground">
                    {file instanceof File
                      ? "Kliknij, żeby wybrać inny"
                      : ".xlsx albo .csv, do 5 MB"}
                  </p>
                </div>
                <input
                  id={name}
                  name={name}
                  type="file"
                  accept=".xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"
                  aria-invalid={fieldState.invalid}
                  onChange={(event) => {
                    onChange(event.target.files?.[0]);
                  }}
                  className="absolute inset-0 cursor-pointer opacity-0"
                />
              </div>
              <FieldDescription>
                Lista uczestników wyeksportowana z wydarzenia rekrutacyjnego. Do
                bazy trafi dopiero to, co zatwierdzisz w ostatnim kroku.
              </FieldDescription>
              {fieldState.invalid ? (
                <FieldError errors={[fieldState.error]} />
              ) : null}
            </Field>
          )}
        />

        <Controller
          name="edition"
          control={form.control}
          render={({ field, fieldState }) => (
            <Field data-invalid={fieldState.invalid}>
              <FieldLabel htmlFor={field.name}>Edycja rekrutacji</FieldLabel>
              <div className="flex gap-2">
                <Input
                  {...field}
                  id={field.name}
                  placeholder={`np. ${suggestedEdition}`}
                  aria-invalid={fieldState.invalid}
                />
                <Button
                  type="button"
                  variant="outline"
                  disabled={field.value === suggestedEdition}
                  onClick={() => {
                    form.setValue("edition", suggestedEdition, {
                      shouldDirty: true,
                      shouldValidate: true,
                    });
                  }}
                  className="max-w-56 shrink-0"
                  title={`Wpisz „${suggestedEdition}”`}
                >
                  <Sparkles />
                  <span className="truncate">{suggestedEdition}</span>
                </Button>
              </div>
              <FieldDescription>
                Zapisze się przy każdej zaimportowanej osobie.
              </FieldDescription>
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
            <Field data-invalid={fieldState.invalid}>
              <FieldLabel htmlFor={field.name}>Data dołączenia</FieldLabel>
              <Input
                {...field}
                id={field.name}
                type="date"
                className="w-fit"
                aria-invalid={fieldState.invalid}
              />
              <FieldDescription>
                Od tego dnia liczy się członkostwo w sekcjach.
              </FieldDescription>
              {fieldState.invalid ? (
                <FieldError errors={[fieldState.error]} />
              ) : null}
            </Field>
          )}
        />

        {form.formState.errors.root === undefined ? null : (
          <FieldError errors={[form.formState.errors.root]} />
        )}

        <div>
          <Button type="submit" disabled={form.formState.isSubmitting}>
            {form.formState.isSubmitting ? "Wczytuję…" : "Wczytaj plik"}
            <ArrowRight />
          </Button>
        </div>
      </FieldGroup>
    </form>
  );
}
