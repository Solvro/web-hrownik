"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { ArrowLeft, CircleAlert, Copy, UserPlus } from "lucide-react";
import { useEffect, useState } from "react";
import type { Control, UseFormReturn } from "react-hook-form";
import { Controller, useFieldArray, useForm, useWatch } from "react-hook-form";
import * as z from "zod";

import { MultiSelect } from "@/components/multi-select";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Combobox } from "@/components/ui/combobox";
import { FieldError } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { UniversityInfoOptions } from "@/lib/integrations/topwr";
import type {
  RecruitmentAnalysis,
  RecruitmentPreviewRow,
  RecruitmentWarning,
  RecruitmentWarningField,
} from "@/lib/member-import/recruitment";
import type { RecruitmentImportRowInput } from "@/lib/schemas/member-import";
import { recruitmentImportRowSchema } from "@/lib/schemas/member-import";
import { studyYearOptions } from "@/lib/schemas/members";
import { showActionError } from "@/lib/show-action-error";
import { cn } from "@/lib/utils";

const previewFormSchema = z.object({
  rows: z.array(recruitmentImportRowSchema),
});
type PreviewFormInput = z.input<typeof previewFormSchema>;
type PreviewFormValues = z.infer<typeof previewFormSchema>;
type PreviewForm = UseFormReturn<PreviewFormInput, unknown, PreviewFormValues>;

const emptySelectValue = "__empty";

/** Highlight for a value from the file that still needs a look. */
const attentionClass =
  "border-amber-500 bg-amber-50 dark:border-amber-500/70 dark:bg-amber-500/10";

export function ImportPreviewTable({
  analysis,
  initialRows,
  sections,
  universityInfo,
  onRowsChange,
  onBack,
  onSubmit,
}: {
  analysis: RecruitmentAnalysis;
  /** Earlier edits of the same rows (after going back, or a refresh). */
  initialRows?: RecruitmentImportRowInput[];
  sections: { id: string; name: string }[];
  universityInfo: UniversityInfoOptions;
  /** Called (debounced) while editing, to keep the edits across a refresh. */
  onRowsChange: (rows: RecruitmentImportRowInput[]) => void;
  onBack: (editedRows: RecruitmentImportRowInput[]) => void;
  onSubmit: (rows: RecruitmentImportRowInput[]) => Promise<string | null>;
}) {
  const [showRejected, setShowRejected] = useState(false);
  const form = useForm<PreviewFormInput, unknown, PreviewFormValues>({
    resolver: zodResolver(previewFormSchema),
    defaultValues: {
      rows:
        initialRows ??
        analysis.rows.map(
          ({ accepted, warnings, duplicateReason, ...row }) => row,
        ),
    },
  });
  const { fields } = useFieldArray({ control: form.control, name: "rows" });
  const included = useWatch({
    control: form.control,
    name: fields.map((_, index) => `rows.${index}.include` as const),
  });

  useEffect(() => {
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const subscription = form.watch(() => {
      clearTimeout(timeout);
      timeout = setTimeout(() => {
        onRowsChange(form.getValues("rows"));
      }, 300);
    });
    return () => {
      clearTimeout(timeout);
      subscription.unsubscribe();
    };
  }, [form, onRowsChange]);

  const acceptedCount = analysis.rows.filter((row) => row.accepted).length;
  const rejectedCount = analysis.rows.length - acceptedCount;
  const includedCount = included.filter(Boolean).length;
  const visibleRows = analysis.rows
    .map((previewRow, index) => ({ previewRow, index }))
    .filter(
      ({ previewRow, index }) =>
        showRejected || previewRow.accepted || included[index],
    );

  const sectionOptions = sections.map((section) => ({
    value: section.id,
    label: section.name,
  }));

  async function submit(values: PreviewFormValues) {
    try {
      const error = await onSubmit(values.rows);
      if (error !== null) {
        form.setError("root", { message: error });
      }
    } catch (error) {
      showActionError(error);
    }
  }

  return (
    <form
      onSubmit={(event) =>
        void form.handleSubmit(submit, (errors) => {
          const invalidRowNumbers = analysis.rows
            .filter((_, index) => errors.rows?.[index] !== undefined)
            .map((row) => row.rowNumber);
          form.setError("root", {
            message: `Popraw pola zaznaczone na czerwono w wierszach: ${invalidRowNumbers.join(", ")}.`,
          });
        })(event)
      }
      noValidate
      className="space-y-4"
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap gap-2 text-sm">
          <Badge variant="secondary">
            Przyjęci: {acceptedCount} z {analysis.rows.length}
          </Badge>
          <Badge>Do importu: {includedCount}</Badge>
        </div>
        {rejectedCount === 0 ? null : (
          <label
            htmlFor="show-rejected-applicants"
            className="flex items-center gap-2 text-sm"
          >
            <Checkbox
              id="show-rejected-applicants"
              checked={showRejected}
              onCheckedChange={(checked) => {
                setShowRejected(checked === true);
              }}
            />
            Pokaż też nieprzyjętych ({rejectedCount})
          </label>
        )}
      </div>

      <p className="text-muted-foreground max-w-3xl text-sm">
        Zaznaczone osoby dołączą do HRownika ze statusem „nowy” i rolą członka w
        wybranych sekcjach. Pola na żółto mają w pliku wartość, której nie udało
        się dopasować, więc rzuć na nie okiem.
      </p>

      {visibleRows.length === 0 ? (
        <p className="text-muted-foreground rounded-lg border border-dashed p-6 text-center text-sm">
          W pliku nikt nie ma sekcji po rekrutacji. Włącz „Pokaż też
          nieprzyjętych”, żeby wybrać osoby ręcznie.
        </p>
      ) : (
        <ul className="space-y-3">
          {visibleRows.map(({ previewRow, index }) => (
            <PreviewRow
              key={fields[index].id}
              form={form}
              index={index}
              previewRow={previewRow}
              sectionOptions={sectionOptions}
              universityInfo={universityInfo}
            />
          ))}
        </ul>
      )}

      {form.formState.errors.root === undefined ? null : (
        <FieldError errors={[form.formState.errors.root]} />
      )}

      <div className="bg-background/95 supports-backdrop-filter:bg-background/80 sticky bottom-0 -mx-4 flex flex-wrap gap-2 border-t px-4 py-3 backdrop-blur sm:-mx-6 sm:px-6">
        <Button
          type="button"
          variant="outline"
          onClick={() => {
            onBack(form.getValues("rows"));
          }}
        >
          <ArrowLeft />
          Wróć do kolumn
        </Button>
        <Button
          type="submit"
          disabled={form.formState.isSubmitting || includedCount === 0}
        >
          <UserPlus />
          {form.formState.isSubmitting
            ? "Importuję…"
            : `Importuj zaznaczonych (${includedCount})`}
        </Button>
      </div>
    </form>
  );
}

function PreviewRow({
  form,
  index,
  previewRow,
  sectionOptions,
  universityInfo,
}: {
  form: PreviewForm;
  index: number;
  previewRow: RecruitmentPreviewRow;
  sectionOptions: { value: string; label: string }[];
  universityInfo: UniversityInfoOptions;
}) {
  const [include, fullName, department, studyYear, studyField] = useWatch({
    control: form.control,
    name: [
      `rows.${index}.include`,
      `rows.${index}.fullName`,
      `rows.${index}.studyDepartment`,
      `rows.${index}.studyYear`,
      `rows.${index}.studyField`,
    ],
  });
  const id = (name: string) => `row-${previewRow.rowNumber}-${name}`;
  const warningsFor = (field: RecruitmentWarningField) =>
    previewRow.warnings.filter((warning) => warning.field === field);
  const isDuplicate = previewRow.duplicateReason !== null;

  const degree = studyYear.includes("inżynierski")
    ? "1DEGREE"
    : studyYear.includes("magisterski")
      ? "2DEGREE"
      : null;
  const fieldOptions = universityInfo.fieldsOfStudy
    .filter(
      (field) =>
        field.value === studyField ||
        ((department === "" || field.department === department) &&
          (degree === null || field.studiesType === degree)),
    )
    .map((field) => ({
      value: field.value,
      label: department === "" ? field.value : field.label,
    }));

  return (
    <li
      className={cn(
        "bg-card @container space-y-4 rounded-lg border p-3 transition-opacity sm:p-4",
        !include && "opacity-60",
      )}
      data-row-number={previewRow.rowNumber}
    >
      <div className="flex items-start gap-3">
        <Controller
          name={`rows.${index}.include`}
          control={form.control}
          render={({ field }) => (
            <Checkbox
              className="mt-0.5"
              checked={field.value}
              disabled={isDuplicate}
              aria-label={`Importuj wiersz ${previewRow.rowNumber}`}
              onCheckedChange={(checked) => {
                field.onChange(checked === true);
              }}
            />
          )}
        />
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <p className="truncate font-medium">
              {fullName.trim() === "" ? "Bez imienia i nazwiska" : fullName}
            </p>
            <span className="text-muted-foreground text-xs">
              wiersz {previewRow.rowNumber}
            </span>
            {previewRow.accepted ? null : (
              <Badge variant="outline">nieprzyjęte zgłoszenie</Badge>
            )}
            {previewRow.warnings.length === 0 || isDuplicate ? null : (
              <Badge
                variant="outline"
                className="border-amber-500/50 text-amber-700 dark:text-amber-400"
              >
                <CircleAlert />
                do sprawdzenia
              </Badge>
            )}
          </div>
          {isDuplicate ? (
            <p className="text-muted-foreground flex items-center gap-1.5 text-xs">
              <Copy className="size-3.5 shrink-0" />
              Pomijamy: {previewRow.duplicateReason}
            </p>
          ) : null}
        </div>
      </div>

      <div className="grid gap-x-4 gap-y-3 @xl:grid-cols-2 @4xl:grid-cols-4">
        <FieldColumn title="Dane osobowe">
          <TextField
            control={form.control}
            name={`rows.${index}.fullName`}
            id={id("fullName")}
            label="Imię i nazwisko"
          />
          <TextField
            control={form.control}
            name={`rows.${index}.email`}
            id={id("email")}
            label="E-mail"
            warnings={warningsFor("email")}
          />
          <div className="grid grid-cols-[minmax(0,1fr)_5.5rem] gap-2">
            <Controller
              name={`rows.${index}.emailKind`}
              control={form.control}
              render={({ field }) => (
                <LabeledField label="Rodzaj adresu" htmlFor={id("emailKind")}>
                  <Select value={field.value} onValueChange={field.onChange}>
                    <SelectTrigger id={id("emailKind")} className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="login">logowanie</SelectItem>
                      <SelectItem value="notification">
                        powiadomienia
                      </SelectItem>
                    </SelectContent>
                  </Select>
                </LabeledField>
              )}
            />
            <TextField
              control={form.control}
              name={`rows.${index}.studentIndex`}
              id={id("studentIndex")}
              label="Indeks"
              warnings={warningsFor("studentIndex")}
            />
          </div>
        </FieldColumn>

        <FieldColumn title="Konta">
          <TextField
            control={form.control}
            name={`rows.${index}.githubUsername`}
            id={id("githubUsername")}
            label="GitHub"
            placeholder="nazwa użytkownika"
            warnings={warningsFor("githubUsername")}
          />
          <TextField
            control={form.control}
            name={`rows.${index}.discordHandleHint`}
            id={id("discordHandleHint")}
            label="Discord"
            placeholder="nazwa użytkownika albo ID"
            warnings={warningsFor("discordHandleHint")}
          />
          <TextField
            control={form.control}
            name={`rows.${index}.facebookUrl`}
            id={id("facebookUrl")}
            label="Facebook"
            placeholder="link do profilu"
            warnings={warningsFor("facebookUrl")}
          />
        </FieldColumn>

        <FieldColumn title="Studia">
          <Controller
            name={`rows.${index}.studyDepartment`}
            control={form.control}
            render={({ field }) => {
              const warnings = warningsFor("studyDepartment");
              const attention = field.value === "" && warnings.length > 0;
              return (
                <LabeledField
                  label="Wydział"
                  htmlFor={id("studyDepartment")}
                  warnings={attention ? warnings : []}
                >
                  <Select
                    value={field.value === "" ? emptySelectValue : field.value}
                    onValueChange={(value) => {
                      const next = value === emptySelectValue ? "" : value;
                      field.onChange(next);
                      const currentField = universityInfo.fieldsOfStudy.find(
                        (option) => option.value === studyField,
                      );
                      if (
                        currentField !== undefined &&
                        currentField.department !== next
                      ) {
                        form.setValue(`rows.${index}.studyField`, "");
                      }
                    }}
                  >
                    <SelectTrigger
                      id={id("studyDepartment")}
                      className={cn("w-full", attention && attentionClass)}
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={emptySelectValue}>brak</SelectItem>
                      {universityInfo.departments.map((option) => (
                        <SelectItem key={option.id} value={option.value}>
                          {option.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </LabeledField>
              );
            }}
          />
          <Controller
            name={`rows.${index}.studyField`}
            control={form.control}
            render={({ field }) => {
              const warnings = warningsFor("studyField");
              const attention = field.value === "" && warnings.length > 0;
              return (
                <LabeledField
                  label="Kierunek"
                  htmlFor={id("studyField")}
                  warnings={attention ? warnings : []}
                >
                  <Combobox
                    id={id("studyField")}
                    options={fieldOptions}
                    value={field.value}
                    onValueChange={(value) => {
                      field.onChange(value);
                      // A field of study always belongs to its own department.
                      const picked = universityInfo.fieldsOfStudy.find(
                        (option) => option.value === value,
                      );
                      if (picked !== undefined) {
                        form.setValue(
                          `rows.${index}.studyDepartment`,
                          picked.department,
                        );
                      }
                    }}
                    placeholder="wybierz"
                    className={cn(attention && attentionClass)}
                  />
                </LabeledField>
              );
            }}
          />
          <Controller
            name={`rows.${index}.studyYear`}
            control={form.control}
            render={({ field }) => {
              const warnings = warningsFor("studyYear");
              const attention = field.value === "" && warnings.length > 0;
              return (
                <LabeledField
                  label="Rok studiów"
                  htmlFor={id("studyYear")}
                  warnings={attention ? warnings : []}
                >
                  <Select
                    value={field.value === "" ? emptySelectValue : field.value}
                    onValueChange={(value) => {
                      field.onChange(value === emptySelectValue ? "" : value);
                    }}
                  >
                    <SelectTrigger
                      id={id("studyYear")}
                      className={cn("w-full", attention && attentionClass)}
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={emptySelectValue}>brak</SelectItem>
                      {studyYearOptions.map((year) => (
                        <SelectItem key={year} value={year}>
                          {year}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </LabeledField>
              );
            }}
          />
        </FieldColumn>

        <FieldColumn title="Rekrutacja">
          <Controller
            name={`rows.${index}.sectionIds`}
            control={form.control}
            render={({ field }) => {
              const warnings = warningsFor("sectionIds");
              const initial =
                form.formState.defaultValues?.rows?.[index]?.sectionIds;
              const attention =
                warnings.length > 0 &&
                field.value.join(",") === (initial ?? []).join(",");
              return (
                <LabeledField
                  label="Sekcje"
                  htmlFor={id("sectionIds")}
                  warnings={attention ? warnings : []}
                >
                  <MultiSelect
                    id={id("sectionIds")}
                    options={sectionOptions}
                    value={field.value}
                    onChange={field.onChange}
                    placeholder="wybierz"
                    className={cn(attention && attentionClass)}
                  />
                </LabeledField>
              );
            }}
          />
        </FieldColumn>
      </div>
    </li>
  );
}

function FieldColumn({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <fieldset className="min-w-0 space-y-2">
      <legend className="text-muted-foreground mb-2 text-xs font-semibold tracking-wide uppercase">
        {title}
      </legend>
      {children}
    </fieldset>
  );
}

function LabeledField({
  label,
  htmlFor,
  warnings = [],
  error,
  children,
}: {
  label: string;
  htmlFor: string;
  /** Unresolved warnings: their message and the value from the file. */
  warnings?: RecruitmentWarning[];
  error?: string;
  children: React.ReactNode;
}) {
  const raws = warnings
    .filter((warning) => warning.raw !== "")
    .map((warning) => `„${warning.raw}”`)
    .join(", ");
  return (
    <div className="min-w-0 space-y-1">
      <label htmlFor={htmlFor} className="text-xs font-medium">
        {label}
      </label>
      {children}
      {error === undefined ? null : (
        <p className="text-destructive text-xs">{error}</p>
      )}
      {error !== undefined || warnings.length === 0 ? null : (
        <p className="text-xs text-amber-700 dark:text-amber-400">
          {warnings[0].message}
          {raws === "" ? "" : `. W pliku: ${raws}`}
        </p>
      )}
    </div>
  );
}

type TextFieldName = `rows.${number}.${
  | "fullName"
  | "email"
  | "studentIndex"
  | "githubUsername"
  | "discordHandleHint"
  | "facebookUrl"}`;

function TextField({
  control,
  name,
  id,
  label,
  placeholder,
  warnings = [],
}: {
  control: Control<PreviewFormInput, unknown, PreviewFormValues>;
  name: TextFieldName;
  id: string;
  label: string;
  placeholder?: string;
  warnings?: RecruitmentWarning[];
}) {
  return (
    <Controller
      name={name}
      control={control}
      render={({ field, fieldState }) => {
        // The file's value is already in the input, so only the hint is shown,
        // until it's edited.
        const attention = warnings.some(
          (warning) => warning.raw === field.value,
        );
        return (
          <LabeledField
            label={label}
            htmlFor={id}
            error={fieldState.error?.message}
            warnings={
              attention
                ? warnings.map((warning) => ({ ...warning, raw: "" }))
                : []
            }
          >
            <Input
              {...field}
              id={id}
              aria-invalid={fieldState.invalid}
              placeholder={placeholder}
              className={cn(attention && !fieldState.invalid && attentionClass)}
            />
          </LabeledField>
        );
      }}
    />
  );
}
