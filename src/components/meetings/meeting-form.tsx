"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { Save, X } from "lucide-react";
import Link from "next/link";
import { Controller, useForm } from "react-hook-form";

import { createMeeting, updateMeeting } from "@/actions/meetings";
import { MultiSelect } from "@/components/multi-select";
import { Button } from "@/components/ui/button";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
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
import { handleFormSubmit } from "@/lib/form-submit";
import {
  MEETING_STATUSES,
  MEETING_TYPES,
  meetingStatusLabels,
  meetingTypeLabels,
} from "@/lib/meetings/labels";
import type { MeetingFormValues } from "@/lib/schemas/meetings";
import { meetingFormSchema } from "@/lib/schemas/meetings";

export function MeetingForm({
  meetingId,
  defaultValues,
  people,
  cancelHref,
}: {
  /** Set when editing. */
  meetingId?: string;
  defaultValues: MeetingFormValues;
  /** Offered as attendees of a new meeting. */
  people?: { id: string; fullName: string }[];
  cancelHref: string;
}) {
  const form = useForm<MeetingFormValues>({
    resolver: zodResolver(meetingFormSchema),
    defaultValues,
  });

  async function onSubmit(values: MeetingFormValues) {
    await (meetingId === undefined
      ? createMeeting(values)
      : updateMeeting(meetingId, values));
  }

  return (
    <form
      onSubmit={handleFormSubmit(form, onSubmit)}
      noValidate
      className="max-w-2xl space-y-5"
    >
      <UnsavedChangesGuard
        when={form.formState.isDirty ? !form.formState.isSubmitting : false}
      />
      <Controller
        name="title"
        control={form.control}
        render={({ field, fieldState }) => (
          <Field data-invalid={fieldState.invalid}>
            <FieldLabel htmlFor={field.name}>Tytuł</FieldLabel>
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
      <div className="grid gap-4 sm:grid-cols-2">
        <Controller
          name="type"
          control={form.control}
          render={({ field, fieldState }) => (
            <Field data-invalid={fieldState.invalid}>
              <FieldLabel htmlFor={field.name}>Rodzaj spotkania</FieldLabel>
              <Select value={field.value} onValueChange={field.onChange}>
                <SelectTrigger id={field.name} className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {MEETING_TYPES.map((type) => (
                    <SelectItem key={type} value={type}>
                      {meetingTypeLabels[type]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          )}
        />
        <Controller
          name="status"
          control={form.control}
          render={({ field, fieldState }) => (
            <Field data-invalid={fieldState.invalid}>
              <FieldLabel htmlFor={field.name}>Status</FieldLabel>
              <Select value={field.value} onValueChange={field.onChange}>
                <SelectTrigger id={field.name} className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {MEETING_STATUSES.map((status) => (
                    <SelectItem key={status} value={status}>
                      {meetingStatusLabels[status]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          )}
        />
        <Controller
          name="date"
          control={form.control}
          render={({ field, fieldState }) => (
            <Field data-invalid={fieldState.invalid}>
              <FieldLabel htmlFor={field.name}>Data</FieldLabel>
              <Input
                {...field}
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
        <Controller
          name="time"
          control={form.control}
          render={({ field, fieldState }) => (
            <Field data-invalid={fieldState.invalid}>
              <FieldLabel htmlFor={field.name}>Godzina</FieldLabel>
              <Input
                {...field}
                id={field.name}
                type="time"
                aria-invalid={fieldState.invalid}
              />
              {fieldState.invalid ? (
                <FieldError errors={[fieldState.error]} />
              ) : null}
            </Field>
          )}
        />
      </div>
      {people === undefined ? null : (
        <Controller
          name="attendeeIds"
          control={form.control}
          render={({ field }) => (
            <Field>
              <FieldLabel htmlFor={field.name}>Uczestnicy</FieldLabel>
              <MultiSelect
                id={field.name}
                options={people.map(({ id, fullName }) => ({
                  value: id,
                  label: fullName,
                }))}
                value={field.value ?? []}
                onChange={field.onChange}
                placeholder="Wybierz uczestników"
              />
              <p className="text-muted-foreground text-sm">
                Podpowiadamy aktualny skład zarządu. Listę zmienisz też później.
              </p>
            </Field>
          )}
        />
      )}
      <Controller
        name="summary"
        control={form.control}
        render={({ field, fieldState }) => (
          <Field data-invalid={fieldState.invalid}>
            <FieldLabel htmlFor={field.name}>Podsumowanie i notatki</FieldLabel>
            <Textarea
              {...field}
              id={field.name}
              rows={6}
              aria-invalid={fieldState.invalid}
            />
            {fieldState.invalid ? (
              <FieldError errors={[fieldState.error]} />
            ) : null}
          </Field>
        )}
      />
      <div className="flex flex-col-reverse gap-2 sm:flex-row">
        <Button asChild variant="outline">
          <Link href={cancelHref}>
            <X data-icon="inline-start" />
            Anuluj
          </Link>
        </Button>
        <Button type="submit" disabled={form.formState.isSubmitting}>
          <Save data-icon="inline-start" />
          {form.formState.isSubmitting ? "Zapisuję…" : "Zapisz"}
        </Button>
      </div>
    </form>
  );
}
