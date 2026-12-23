"use client";
import { zodResolver } from "@hookform/resolvers/zod";
import { Save, X } from "lucide-react";
import { useRouter } from "next/navigation";
import type { ReactNode } from "react";
import { useState } from "react";
import { Controller, useForm } from "react-hook-form";

import {
  createAccessRule,
  previewCreateAccessRule,
  previewUpdateAccessRule,
  updateAccessRule,
} from "@/actions/access";
import { MultiSelect } from "@/components/multi-select";
import { memberStatusLabels } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Combobox } from "@/components/ui/combobox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ASSIGNABLE_LEVELS, TARGET_KIND_PROVIDER } from "@/lib/access/catalog";
import {
  SUBJECT_TYPE_LABELS,
  TARGET_KIND_LABELS,
  levelLabel,
} from "@/lib/access/describe";
import type {
  AccessProviderKey,
  AccessSubjectType,
  AccessTargetKind,
} from "@/lib/access/types";
import type {
  AccessRuleRow,
  AccessSubjectOptions,
  AccessTargetRow,
} from "@/lib/access/views";
import { handleFormSubmit } from "@/lib/form-submit";
import type { AccessRuleFormValues } from "@/lib/schemas/access";
import {
  accessRuleFormSchema,
  accessSubjectTypeOptions,
  accessTargetKindOptions,
} from "@/lib/schemas/access";
import { memberStatusOptions } from "@/lib/schemas/members";
import { showActionError } from "@/lib/show-action-error";

import { TargetCombobox } from "./target-combobox";
import { useAccessConfirmedSubmit } from "./use-access-confirmed-submit";

const subjectOptionKey: Record<
  Exclude<AccessSubjectType, "member_status">,
  keyof AccessSubjectOptions
> = {
  section: "sections",
  role_definition: "roles",
  team: "teams",
  project: "projects",
  project_leads: "projects",
};

/**
 * Creates or edits a rule „kto → co → poziom". The diff of the change is
 * previewed for everyone it affects before saving. `subject` fixes who the
 * rule is about (contextual editing on a section or role).
 */
export function AccessRuleDialog({
  provider,
  targets,
  subjects,
  rule,
  subject,
  trigger,
}: {
  provider: AccessProviderKey;
  targets: AccessTargetRow[];
  subjects: AccessSubjectOptions;
  rule?: AccessRuleRow;
  subject?: { type: Exclude<AccessSubjectType, "member_status">; id: string };
  trigger: ReactNode;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const confirmAccess = useAccessConfirmedSubmit();
  const kinds = accessTargetKindOptions.filter(
    (kind) => TARGET_KIND_PROVIDER[kind] === provider,
  );
  const defaultValues: AccessRuleFormValues = {
    provider,
    subjectType: rule?.subjectType ?? subject?.type ?? "member_status",
    subjectId: rule?.subjectId ?? subject?.id ?? "",
    statuses: (rule?.statuses ?? []) as AccessRuleFormValues["statuses"],
    targetKind:
      rule?.targetKind ??
      kinds.find((kind) => kind.endsWith("role") || kind.endsWith("team")) ??
      kinds[0],
    targetId: rule?.targetId ?? "",
    targetLabel: rule?.targetLabel ?? "",
    accessLevel: rule?.accessLevel ?? "",
  };
  const form = useForm<AccessRuleFormValues>({
    resolver: zodResolver(accessRuleFormSchema),
    defaultValues,
  });
  const subjectType = form.watch("subjectType");
  const targetKind = form.watch("targetKind");
  const levels = ASSIGNABLE_LEVELS[targetKind];

  async function onSubmit(values: AccessRuleFormValues) {
    try {
      const saved = await confirmAccess.run({
        preview: async () =>
          rule === undefined
            ? previewCreateAccessRule(values)
            : previewUpdateAccessRule(rule.id, values),
        commit: async (approved) =>
          rule === undefined
            ? createAccessRule(values, approved)
            : updateAccessRule(rule.id, values, approved),
        title: "Zmiany dostępów po zapisaniu reguły",
      });
      if (saved !== null) {
        setOpen(false);
        form.reset(values);
        router.refresh();
      }
    } catch (error) {
      showActionError(error);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) {
          form.reset(defaultValues);
        }
      }}
    >
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {rule === undefined ? "Nowa reguła" : "Edytuj regułę"}
          </DialogTitle>
          <DialogDescription>
            Określ, kto dostaje jaki dostęp: według statusu, sekcji, roli,
            zespołu albo projektu.
          </DialogDescription>
        </DialogHeader>
        <form noValidate onSubmit={handleFormSubmit(form, onSubmit)}>
          <FieldGroup>
            {subject === undefined ? (
              <Controller
                name="subjectType"
                control={form.control}
                render={({ field, fieldState }) => (
                  <Field data-invalid={fieldState.invalid}>
                    <FieldLabel htmlFor={field.name}>Kogo dotyczy</FieldLabel>
                    <Select
                      value={field.value}
                      onValueChange={(value) => {
                        field.onChange(value);
                        form.setValue("subjectId", "");
                      }}
                    >
                      <SelectTrigger
                        id={field.name}
                        aria-invalid={fieldState.invalid}
                      >
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {accessSubjectTypeOptions.map((type) => (
                          <SelectItem key={type} value={type}>
                            {SUBJECT_TYPE_LABELS[type]}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </Field>
                )}
              />
            ) : null}
            {subjectType === "member_status" ? (
              <Controller
                name="statuses"
                control={form.control}
                render={({ field, fieldState }) => (
                  <Field data-invalid={fieldState.invalid}>
                    <FieldLabel htmlFor={field.name}>Statusy</FieldLabel>
                    <MultiSelect
                      id={field.name}
                      aria-invalid={fieldState.invalid}
                      options={memberStatusOptions.map((status) => ({
                        value: status,
                        label: memberStatusLabels[status],
                      }))}
                      value={field.value}
                      onChange={field.onChange}
                      placeholder="Wybierz statusy"
                    />
                    {fieldState.invalid ? (
                      <FieldError errors={[fieldState.error]} />
                    ) : null}
                  </Field>
                )}
              />
            ) : subject === undefined ? (
              <Controller
                name="subjectId"
                control={form.control}
                render={({ field, fieldState }) => (
                  <Field data-invalid={fieldState.invalid}>
                    <FieldLabel htmlFor={field.name}>
                      {SUBJECT_TYPE_LABELS[subjectType]}
                    </FieldLabel>
                    <Combobox
                      id={field.name}
                      aria-invalid={fieldState.invalid}
                      options={subjects[subjectOptionKey[subjectType]].map(
                        (option) => ({
                          value: option.id,
                          label: option.name,
                        }),
                      )}
                      value={field.value ?? ""}
                      onValueChange={field.onChange}
                    />
                    {fieldState.invalid ? (
                      <FieldError errors={[fieldState.error]} />
                    ) : null}
                  </Field>
                )}
              />
            ) : null}
            <Controller
              name="targetKind"
              control={form.control}
              render={({ field, fieldState }) => (
                <Field data-invalid={fieldState.invalid}>
                  <FieldLabel htmlFor={field.name}>Rodzaj celu</FieldLabel>
                  <Select
                    value={field.value}
                    onValueChange={(value) => {
                      field.onChange(value as AccessTargetKind);
                      form.setValue("targetId", "");
                      form.setValue("accessLevel", "");
                    }}
                  >
                    <SelectTrigger
                      id={field.name}
                      aria-invalid={fieldState.invalid}
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {kinds.map((kind) => (
                        <SelectItem key={kind} value={kind}>
                          {TARGET_KIND_LABELS[kind]}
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
              name="targetId"
              control={form.control}
              render={({ field, fieldState }) => (
                <Field data-invalid={fieldState.invalid}>
                  <FieldLabel htmlFor={field.name}>Cel</FieldLabel>
                  <TargetCombobox
                    id={field.name}
                    invalid={fieldState.invalid}
                    targets={targets.filter(
                      (target) => target.kind === targetKind,
                    )}
                    value={field.value}
                    onValueChange={(target) => {
                      field.onChange(target?.externalId ?? "");
                      form.setValue("targetLabel", target?.label ?? "");
                    }}
                  />
                  {fieldState.invalid ? (
                    <FieldError errors={[fieldState.error]} />
                  ) : null}
                </Field>
              )}
            />
            {levels === undefined ? null : (
              <Controller
                name="accessLevel"
                control={form.control}
                render={({ field, fieldState }) => (
                  <Field data-invalid={fieldState.invalid}>
                    <FieldLabel htmlFor={field.name}>Poziom</FieldLabel>
                    <Select
                      value={field.value ?? ""}
                      onValueChange={field.onChange}
                    >
                      <SelectTrigger
                        id={field.name}
                        aria-invalid={fieldState.invalid}
                      >
                        <SelectValue placeholder="Wybierz poziom" />
                      </SelectTrigger>
                      <SelectContent>
                        {levels.map((level) => (
                          <SelectItem key={level} value={level}>
                            {levelLabel(level)}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    {field.value === "organizer" ? (
                      <FieldDescription>
                        Menedżerów dysku HRownik nigdy sam nie usuwa ani nie
                        obniża im poziomu.
                      </FieldDescription>
                    ) : null}
                    {fieldState.invalid ? (
                      <FieldError errors={[fieldState.error]} />
                    ) : null}
                  </Field>
                )}
              />
            )}
          </FieldGroup>
          <DialogFooter className="mt-4">
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setOpen(false);
              }}
            >
              <X aria-hidden="true" data-icon="inline-start" />
              Anuluj
            </Button>
            <Button type="submit" disabled={form.formState.isSubmitting}>
              <Save aria-hidden="true" data-icon="inline-start" />
              Zapisz regułę
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
