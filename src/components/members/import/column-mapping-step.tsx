"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import type { LucideIcon } from "lucide-react";
import {
  ArrowLeft,
  ArrowRight,
  AtSign,
  BookOpen,
  Building2,
  CalendarDays,
  CircleAlert,
  FileSpreadsheet,
  GitBranch,
  GraduationCap,
  Hash,
  IdCard,
  Info,
  Link2,
  Mail,
  MessageCircle,
  MousePointerClick,
  UserRound,
  Users,
} from "lucide-react";
import { useEffect } from "react";
import { Controller, useForm, useWatch } from "react-hook-form";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { FieldError } from "@/components/ui/field";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { handleFormSubmit } from "@/lib/form-submit";
import type {
  ColumnMapping,
  MappingConfidence,
  RecruitmentImportField,
} from "@/lib/member-import/columns";
import {
  recruitmentImportFieldLabels,
  requiredMappingLabels,
} from "@/lib/member-import/columns";
import type { RecruitmentAnalysis } from "@/lib/member-import/recruitment";
import { declineNumeric } from "@/lib/polish";
import type { ColumnMappingFormValues } from "@/lib/schemas/member-import";
import {
  columnMappingFormSchema,
  toColumnMapping,
  toColumnMappingFormValues,
} from "@/lib/schemas/member-import";
import { showActionError } from "@/lib/show-action-error";
import { cn } from "@/lib/utils";

const skipValue = "__none";

const requiredFields = new Set<RecruitmentImportField>([
  "firstName",
  "lastName",
  "email",
]);

const fieldGroups: {
  title: string;
  icon: LucideIcon;
  fields: RecruitmentImportField[];
}[] = [
  {
    title: "Dane osobowe",
    icon: UserRound,
    fields: ["firstName", "lastName", "fullName", "email"],
  },
  {
    title: "Zgłoszenie i studia",
    icon: GraduationCap,
    fields: [
      "externalId",
      "sections",
      "studentIndex",
      "studyDepartment",
      "studyField",
      "studyYear",
    ],
  },
  {
    title: "Konta",
    icon: AtSign,
    fields: [
      "githubUsername",
      "githubPortfolio",
      "discordHandleHint",
      "facebookUrl",
    ],
  },
];

const fieldIcons: Record<RecruitmentImportField, LucideIcon> = {
  firstName: UserRound,
  lastName: UserRound,
  fullName: UserRound,
  email: Mail,
  externalId: Hash,
  sections: Users,
  studentIndex: IdCard,
  studyDepartment: Building2,
  studyField: BookOpen,
  studyYear: CalendarDays,
  githubUsername: GitBranch,
  githubPortfolio: GitBranch,
  discordHandleHint: MessageCircle,
  facebookUrl: Link2,
};

const fieldDescriptions: Partial<Record<RecruitmentImportField, string>> = {
  fullName: "Gdy imię i nazwisko są w jednej kolumnie.",
  externalId: "Pozwala rozpoznać te same osoby przy kolejnym imporcie.",
  sections: "Pusta komórka oznacza, że osoba nie przeszła rekrutacji.",
  githubPortfolio: "Przyda się, gdy ktoś wkleił tu link do github.com.",
};

type MappingStatus = MappingConfidence | "manual" | "skipped" | "missing";

const statusStyles: Record<
  MappingStatus,
  { label: string; bars: number; text: string; bar: string; chip: string }
> = {
  high: {
    label: "Pewne",
    bars: 3,
    text: "text-emerald-700 dark:text-emerald-400",
    bar: "bg-emerald-500",
    chip: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400",
  },
  medium: {
    label: "Raczej pewne",
    bars: 2,
    text: "text-amber-700 dark:text-amber-400",
    bar: "bg-amber-500",
    chip: "bg-amber-500/10 text-amber-700 dark:text-amber-400",
  },
  low: {
    label: "Do sprawdzenia",
    bars: 1,
    text: "text-orange-700 dark:text-orange-400",
    bar: "bg-orange-500",
    chip: "bg-orange-500/10 text-orange-700 dark:text-orange-400",
  },
  manual: {
    label: "Wybrane przez Ciebie",
    bars: 0,
    text: "text-sky-700 dark:text-sky-400",
    bar: "bg-sky-500",
    chip: "bg-sky-500/10 text-sky-700 dark:text-sky-400",
  },
  skipped: {
    label: "Pominięte",
    bars: 0,
    text: "text-muted-foreground",
    bar: "bg-muted-foreground",
    chip: "bg-muted text-muted-foreground",
  },
  missing: {
    label: "Wybierz kolumnę",
    bars: 0,
    text: "text-destructive",
    bar: "bg-destructive",
    chip: "bg-destructive/10 text-destructive",
  },
};

export function ColumnMappingStep({
  analysis,
  fileName,
  initialValues,
  hasEditedRows,
  onValuesChange,
  onBack,
  onConfirm,
}: {
  analysis: RecruitmentAnalysis;
  fileName?: string;
  /** The form as left before a refresh, if it differs from the analysis. */
  initialValues?: ColumnMappingFormValues;
  hasEditedRows: boolean;
  onValuesChange: (values: ColumnMappingFormValues) => void;
  onBack: () => void;
  onConfirm: (mapping: ColumnMapping) => Promise<string | null>;
}) {
  const form = useForm<ColumnMappingFormValues>({
    resolver: zodResolver(columnMappingFormSchema),
    defaultValues: initialValues ?? toColumnMappingFormValues(analysis.mapping),
  });
  const values = useWatch({ control: form.control });

  useEffect(() => {
    const subscription = form.watch((current) => {
      onValuesChange(current as ColumnMappingFormValues);
    });
    return () => {
      subscription.unsubscribe();
    };
  }, [form, onValuesChange]);

  // Headers can repeat or be blank, so a column is identified by position.
  const columns = analysis.headers.map((header, index) => ({
    value: String(index),
    label: `${index + 1}. ${header || "(bez nazwy)"}`,
  }));

  function statusOf(
    field: RecruitmentImportField,
    value: string | undefined,
  ): MappingStatus {
    if (value === undefined || value === "") {
      const nameMapped =
        field !== "email" &&
        (values.fullName ?? "") !== "" &&
        field !== "fullName";
      return requiredFields.has(field) && !nameMapped ? "missing" : "skipped";
    }
    const detected = analysis.detected[field];
    return detected !== undefined && value === String(detected.columnIndex)
      ? detected.confidence
      : "manual";
  }

  const counts = { sure: 0, check: 0 };
  for (const group of fieldGroups) {
    for (const field of group.fields) {
      const status = statusOf(field, values[field]);
      if (status === "high") {
        counts.sure += 1;
      } else if (status === "medium" || status === "low") {
        counts.check += 1;
      }
    }
  }

  async function onSubmit(submitted: ColumnMappingFormValues) {
    try {
      const error = await onConfirm(toColumnMapping(submitted));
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
      className="max-w-4xl space-y-6"
    >
      <div className="bg-muted/40 flex flex-wrap items-center gap-x-6 gap-y-3 rounded-lg border px-4 py-3">
        <div className="flex min-w-0 items-center gap-3">
          <span className="bg-background flex size-10 shrink-0 items-center justify-center rounded-md border">
            <FileSpreadsheet className="text-primary size-5" />
          </span>
          <div className="min-w-0">
            <p className="truncate text-sm font-medium">
              {fileName ?? "Wczytany plik"}
            </p>
            <p className="text-muted-foreground text-xs">
              {declineNumeric(analysis.headers.length, {
                singular: "kolumna",
                paucal: "kolumny",
                plural: "kolumn",
              })}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-x-5 gap-y-1 text-xs sm:ml-auto">
          <span className="flex items-center gap-1.5">
            <ConfidenceBars status="high" />
            Pewne: {counts.sure}
          </span>
          <span className="flex items-center gap-1.5">
            <ConfidenceBars status="low" />
            Do sprawdzenia: {counts.check}
          </span>
        </div>
      </div>

      <p className="text-muted-foreground text-sm">
        Sprawdź, z której kolumny pliku bierzemy każde pole. Do HRownika trafią
        tylko pola z tej listy, więc odpowiedzi na pytania otwarte czy terminy
        rozmów zostaną w pliku.
      </p>

      {hasEditedRows ? (
        <Alert>
          <Info />
          <AlertTitle>Twoje poprawki są zapisane</AlertTitle>
          <AlertDescription>
            Jeśli zmienisz kolumny, osoby wczytają się z pliku od nowa i
            poprawki przepadną.
          </AlertDescription>
        </Alert>
      ) : null}

      {analysis.missingFields.length === 0 ? null : (
        <Alert variant="destructive">
          <CircleAlert />
          <AlertTitle>Brakuje wymaganych kolumn</AlertTitle>
          <AlertDescription>
            Wybierz je ręcznie:{" "}
            {analysis.missingFields
              .map((field) => requiredMappingLabels[field])
              .join(", ")}
            .
          </AlertDescription>
        </Alert>
      )}

      {fieldGroups.map((group) => (
        <section
          key={group.title}
          className="bg-card @container overflow-hidden rounded-lg border"
        >
          <h3 className="bg-muted/30 flex items-center gap-2 border-b px-4 py-2.5 text-sm font-medium">
            <group.icon className="text-muted-foreground size-4" />
            {group.title}
          </h3>
          <div className="divide-y">
            {group.fields.map((importField) => (
              <Controller
                key={importField}
                name={importField}
                control={form.control}
                render={({ field, fieldState }) => {
                  const status = statusOf(importField, field.value);
                  const Icon = fieldIcons[importField];
                  const sample =
                    field.value === ""
                      ? null
                      : (analysis.columnSamples[Number(field.value)] ?? "");
                  const description = fieldDescriptions[importField];
                  return (
                    <div className="grid items-start gap-x-4 gap-y-2 px-4 py-3 @2xl:grid-cols-[minmax(0,16rem)_minmax(0,1fr)_9.5rem]">
                      <div className="flex items-start gap-3">
                        <span
                          className={cn(
                            "flex size-8 shrink-0 items-center justify-center rounded-md",
                            statusStyles[status].chip,
                          )}
                        >
                          <Icon className="size-4" />
                        </span>
                        <div className="min-w-0 pt-0.5">
                          <label
                            htmlFor={`mapping-${importField}`}
                            className="text-sm font-medium"
                          >
                            {recruitmentImportFieldLabels[importField]}
                            {requiredFields.has(importField) ? (
                              <span className="text-destructive"> *</span>
                            ) : null}
                          </label>
                          {description === undefined ? null : (
                            <p className="text-muted-foreground text-xs">
                              {description}
                            </p>
                          )}
                        </div>
                      </div>

                      <div className="min-w-0 space-y-1">
                        <Select
                          value={field.value === "" ? skipValue : field.value}
                          onValueChange={(value) => {
                            field.onChange(value === skipValue ? "" : value);
                          }}
                        >
                          <SelectTrigger
                            id={`mapping-${importField}`}
                            aria-invalid={fieldState.invalid}
                            className="w-full"
                          >
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value={skipValue}>
                              Pomiń to pole
                            </SelectItem>
                            {columns.map((column) => (
                              <SelectItem
                                key={column.value}
                                value={column.value}
                              >
                                <span className="truncate">{column.label}</span>
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                        {sample === null ? null : (
                          <p className="text-muted-foreground truncate px-1 text-xs">
                            {sample === ""
                              ? "Kolumna jest pusta"
                              : `Np. ${sample}`}
                          </p>
                        )}
                        {fieldState.invalid ? (
                          <FieldError errors={[fieldState.error]} />
                        ) : null}
                      </div>

                      <MappingStatusLabel status={status} />
                    </div>
                  );
                }}
              />
            ))}
          </div>
        </section>
      ))}

      {form.formState.errors.root === undefined ? null : (
        <FieldError errors={[form.formState.errors.root]} />
      )}

      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" onClick={onBack}>
          <ArrowLeft />
          Wróć
        </Button>
        <Button type="submit" disabled={form.formState.isSubmitting}>
          {form.formState.isSubmitting
            ? "Przetwarzam…"
            : "Przetwórz zgłoszenia"}
          <ArrowRight />
        </Button>
      </div>
    </form>
  );
}

function MappingStatusLabel({ status }: { status: MappingStatus }) {
  const style = statusStyles[status];
  return (
    <span
      className={cn(
        "flex items-center gap-2 text-xs font-medium @2xl:h-9",
        style.text,
      )}
    >
      {status === "manual" ? (
        <MousePointerClick className="size-3.5" />
      ) : (
        <ConfidenceBars status={status} />
      )}
      {style.label}
    </span>
  );
}

/** Signal-strength style meter: three bars for a sure match, one for a guess. */
function ConfidenceBars({ status }: { status: MappingStatus }) {
  const style = statusStyles[status];
  return (
    <span aria-hidden className="flex h-3 items-end gap-0.5">
      {[1, 2, 3].map((level) => (
        <span
          key={level}
          className={cn(
            "w-1 rounded-full",
            level === 1 ? "h-1.5" : level === 2 ? "h-2.5" : "h-3",
            level <= style.bars ? style.bar : "bg-muted-foreground/25",
          )}
        />
      ))}
    </span>
  );
}
