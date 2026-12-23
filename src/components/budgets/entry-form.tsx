"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { Save, X } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { Controller, useForm, useWatch } from "react-hook-form";

import { createBudgetEntry, updateBudgetEntry } from "@/actions/budgets";
import { Button } from "@/components/ui/button";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
  FieldSet,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { UnsavedChangesGuard } from "@/components/unsaved-changes-guard";
import type { BudgetEntryStatus, BudgetEntryType } from "@/lib/budgets/rules";
import {
  entryStatusLabels,
  entryTypeLabels,
  statusExplanation,
} from "@/lib/budgets/rules";
import { handleFormSubmit } from "@/lib/form-submit";
import { isRedirectError } from "@/lib/redirect-error";
import type {
  BudgetEntryFormValues,
  BudgetTarget,
} from "@/lib/schemas/budgets";
import { budgetEntryFormSchema } from "@/lib/schemas/budgets";
import { showActionError } from "@/lib/show-action-error";

export function BudgetEntryForm({
  mode,
  target,
  entryId,
  categories,
  statuses,
  actualsOnly,
  approvedAt,
  defaultValues,
  cancelHref,
}: {
  mode: "create" | "edit";
  target: BudgetTarget;
  entryId?: string;
  categories: { id: string; name: string; type: BudgetEntryType }[];
  /** Statuses this person may save the entry with. */
  statuses: BudgetEntryStatus[];
  /** An approved entry: only the actual amount, day and document change. */
  actualsOnly: boolean;
  /** When finance approved the entry, if it did. */
  approvedAt?: Date | null;
  defaultValues: BudgetEntryFormValues;
  cancelHref: string;
}) {
  const form = useForm<BudgetEntryFormValues>({
    resolver: zodResolver(budgetEntryFormSchema),
    defaultValues,
  });
  const [navigating, setNavigating] = useState(false);
  const hasUnsavedChanges =
    form.formState.isDirty && !form.formState.isSubmitting;
  const type = useWatch({ control: form.control, name: "type" });
  const status = useWatch({ control: form.control, name: "status" });
  const typeCategories = categories.filter(
    (category) => category.type === type,
  );
  const locked = actualsOnly;
  // Planned fields apply while planning; actual ones once it happened.
  const showActuals =
    actualsOnly || status === "incurred" || status === "settled";

  async function onSubmit(values: BudgetEntryFormValues) {
    try {
      if (mode === "create") {
        await createBudgetEntry(target, values);
      } else if (entryId !== undefined) {
        await updateBudgetEntry(entryId, values);
      }
    } catch (error) {
      if (isRedirectError(error)) {
        setNavigating(true);
        form.reset(form.getValues());
        throw error;
      }
      showActionError(error);
    }
  }

  return (
    <form
      onSubmit={handleFormSubmit(form, onSubmit)}
      noValidate
      className="max-w-2xl"
    >
      <UnsavedChangesGuard when={hasUnsavedChanges} />
      <FieldSet disabled={form.formState.isSubmitting || navigating}>
        <FieldGroup>
          {actualsOnly ? (
            <p className="bg-muted text-muted-foreground rounded-lg p-3 text-sm">
              Ta pozycja została zaakceptowana
              {approvedAt === null || approvedAt === undefined
                ? ""
                : ` ${approvedAt.toLocaleDateString("pl-PL")}`}{" "}
              przez zarząd lub osobę od finansów, więc pozostałe pola są
              zablokowane. Możesz tylko dopisać albo poprawić, ile naprawdę
              wydano lub wpłynęło, kiedy to było i dokument.
            </p>
          ) : null}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Controller
              name="type"
              control={form.control}
              render={({ field, fieldState }) => (
                <Field data-invalid={fieldState.invalid}>
                  <FieldLabel htmlFor={field.name}>Rodzaj</FieldLabel>
                  <Select
                    value={field.value}
                    disabled={locked}
                    onValueChange={(value) => {
                      field.onChange(value);
                      form.setValue("categoryId", "", { shouldDirty: true });
                    }}
                  >
                    <SelectTrigger
                      id={field.name}
                      aria-invalid={fieldState.invalid}
                      className="w-full"
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {Object.entries(entryTypeLabels).map(([value, label]) => (
                        <SelectItem key={value} value={value}>
                          {label}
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
              name="categoryId"
              control={form.control}
              render={({ field, fieldState }) => (
                <Field data-invalid={fieldState.invalid}>
                  <FieldLabel htmlFor={field.name}>Kategoria</FieldLabel>
                  <Select
                    value={field.value}
                    disabled={locked}
                    onValueChange={field.onChange}
                  >
                    <SelectTrigger
                      id={field.name}
                      aria-invalid={fieldState.invalid}
                      className="w-full"
                    >
                      <SelectValue placeholder="Wybierz kategorię" />
                    </SelectTrigger>
                    <SelectContent>
                      {typeCategories.map((category) => (
                        <SelectItem key={category.id} value={category.id}>
                          {category.name}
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
          </div>
          <Controller
            name="title"
            control={form.control}
            render={({ field, fieldState }) => (
              <Field data-invalid={fieldState.invalid}>
                <FieldLabel htmlFor={field.name}>Tytuł</FieldLabel>
                <Input
                  {...field}
                  id={field.name}
                  disabled={locked}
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
                <FieldLabel htmlFor={field.name}>Opis (opcjonalnie)</FieldLabel>
                <Textarea
                  {...field}
                  id={field.name}
                  rows={3}
                  disabled={locked}
                  aria-invalid={fieldState.invalid}
                />
                {fieldState.invalid ? (
                  <FieldError errors={[fieldState.error]} />
                ) : null}
              </Field>
            )}
          />
          {actualsOnly ? null : (
            <Controller
              name="status"
              control={form.control}
              render={({ field, fieldState }) => (
                <Field data-invalid={fieldState.invalid}>
                  <FieldLabel htmlFor={field.name}>Status</FieldLabel>
                  <Select
                    value={field.value}
                    disabled={statuses.length <= 1}
                    onValueChange={field.onChange}
                  >
                    <SelectTrigger
                      id={field.name}
                      aria-invalid={fieldState.invalid}
                      className="w-full sm:w-64"
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {statuses.map((value) => (
                        <SelectItem key={value} value={value}>
                          {entryStatusLabels[value]}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {target.scope === "project" ? (
                    <FieldDescription>{statusExplanation}</FieldDescription>
                  ) : null}
                  {fieldState.invalid ? (
                    <FieldError errors={[fieldState.error]} />
                  ) : null}
                </Field>
              )}
            />
          )}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Controller
              name="plannedAmount"
              control={form.control}
              render={({ field, fieldState }) => (
                <Field data-invalid={fieldState.invalid}>
                  <FieldLabel htmlFor={field.name}>
                    Kwota planowana (zł)
                  </FieldLabel>
                  <Input
                    {...field}
                    id={field.name}
                    inputMode="decimal"
                    placeholder="np. 1 234,56"
                    disabled={locked}
                    aria-invalid={fieldState.invalid}
                  />
                  {fieldState.invalid ? (
                    <FieldError errors={[fieldState.error]} />
                  ) : null}
                </Field>
              )}
            />
            <Controller
              name="plannedAt"
              control={form.control}
              render={({ field, fieldState }) => (
                <Field data-invalid={fieldState.invalid}>
                  <FieldLabel htmlFor={field.name}>Data planowana</FieldLabel>
                  <Input
                    {...field}
                    value={field.value ?? ""}
                    id={field.name}
                    type="date"
                    disabled={locked}
                    aria-invalid={fieldState.invalid}
                  />
                  {fieldState.invalid ? (
                    <FieldError errors={[fieldState.error]} />
                  ) : null}
                </Field>
              )}
            />
            {showActuals ? (
              <>
                <Controller
                  name="actualAmount"
                  control={form.control}
                  render={({ field, fieldState }) => (
                    <Field data-invalid={fieldState.invalid}>
                      <FieldLabel htmlFor={field.name}>
                        Kwota rzeczywista (zł)
                      </FieldLabel>
                      <Input
                        {...field}
                        id={field.name}
                        inputMode="decimal"
                        placeholder="np. 1 234,56"
                        aria-invalid={fieldState.invalid}
                      />
                      {fieldState.invalid ? (
                        <FieldError errors={[fieldState.error]} />
                      ) : null}
                    </Field>
                  )}
                />
                <Controller
                  name="occurredAt"
                  control={form.control}
                  render={({ field, fieldState }) => (
                    <Field data-invalid={fieldState.invalid}>
                      <FieldLabel htmlFor={field.name}>
                        Data realizacji
                      </FieldLabel>
                      <Input
                        {...field}
                        value={field.value ?? ""}
                        id={field.name}
                        type="date"
                        aria-invalid={fieldState.invalid}
                      />
                      {fieldState.invalid ? (
                        <FieldError errors={[fieldState.error]} />
                      ) : null}
                    </Field>
                  )}
                />
              </>
            ) : null}
          </div>
          <Controller
            name="documentUrl"
            control={form.control}
            render={({ field, fieldState }) => (
              <Field data-invalid={fieldState.invalid}>
                <FieldLabel htmlFor={field.name}>
                  Link do faktury lub dokumentu (opcjonalnie)
                </FieldLabel>
                <Input
                  {...field}
                  id={field.name}
                  type="url"
                  inputMode="url"
                  placeholder="https://…"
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
              <Save aria-hidden="true" data-icon="inline-start" />
              {mode === "create" ? "Dodaj pozycję" : "Zapisz"}
            </Button>
            <Button type="button" variant="outline" asChild>
              <Link href={cancelHref} prefetch={false}>
                <X aria-hidden="true" data-icon="inline-start" />
                Anuluj
              </Link>
            </Button>
          </div>
        </FieldGroup>
      </FieldSet>
    </form>
  );
}
