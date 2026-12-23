"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { Pencil, Plus, Save, X } from "lucide-react";
import { useState } from "react";
import { Controller, useForm } from "react-hook-form";

import { addActionItem, updateActionItem } from "@/actions/meetings";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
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
import { handleFormSubmit } from "@/lib/form-submit";
import { ACTION_STATUSES, actionStatusLabels } from "@/lib/meetings/labels";
import type { ActionItemFormValues } from "@/lib/schemas/meetings";
import { actionItemFormSchema } from "@/lib/schemas/meetings";

import { PersonSelect } from "./person-select";

const emptyValues: ActionItemFormValues = {
  title: "",
  description: "",
  ownerMemberId: "",
  dueAt: "",
  status: "open",
  agendaItemId: "",
};

const NO_AGENDA_ITEM = "__none__";

export function ActionItemDialog({
  meetingId,
  item,
  people,
  agendaItems,
}: {
  meetingId: string;
  /** Set when editing. */
  item?: { id: string; values: ActionItemFormValues };
  people: { id: string; fullName: string }[];
  agendaItems: { id: string; title: string }[];
}) {
  const [open, setOpen] = useState(false);
  const form = useForm<ActionItemFormValues>({
    resolver: zodResolver(actionItemFormSchema),
    defaultValues: item?.values ?? emptyValues,
  });

  async function onSubmit(values: ActionItemFormValues) {
    if (item === undefined) {
      await addActionItem(meetingId, values);
      form.reset(emptyValues);
    } else {
      await updateActionItem(item.id, values);
    }
    setOpen(false);
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) {
          form.reset(item?.values ?? emptyValues);
        }
      }}
    >
      <DialogTrigger asChild>
        {item === undefined ? (
          <Button type="button" variant="outline">
            <Plus data-icon="inline-start" />
            Dodaj zadanie
          </Button>
        ) : (
          <Button type="button" variant="outline" size="sm">
            <Pencil data-icon="inline-start" />
            Edytuj
          </Button>
        )}
      </DialogTrigger>
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            {item === undefined ? "Nowe zadanie" : "Edytuj zadanie"}
          </DialogTitle>
        </DialogHeader>
        <form
          onSubmit={handleFormSubmit(form, onSubmit)}
          noValidate
          className="space-y-4"
        >
          <Controller
            name="title"
            control={form.control}
            render={({ field, fieldState }) => (
              <Field data-invalid={fieldState.invalid}>
                <FieldLabel htmlFor={field.name}>Co trzeba zrobić</FieldLabel>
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
                <Textarea
                  {...field}
                  id={field.name}
                  rows={3}
                  aria-invalid={fieldState.invalid}
                />
                {fieldState.invalid ? (
                  <FieldError errors={[fieldState.error]} />
                ) : null}
              </Field>
            )}
          />
          <Controller
            name="ownerMemberId"
            control={form.control}
            render={({ field, fieldState }) => (
              <Field data-invalid={fieldState.invalid}>
                <FieldLabel htmlFor={field.name}>Kto to robi</FieldLabel>
                <PersonSelect
                  id={field.name}
                  people={people}
                  value={field.value}
                  onChange={field.onChange}
                />
                {fieldState.invalid ? (
                  <FieldError errors={[fieldState.error]} />
                ) : null}
              </Field>
            )}
          />
          <div className="grid gap-4 sm:grid-cols-2">
            <Controller
              name="dueAt"
              control={form.control}
              render={({ field, fieldState }) => (
                <Field data-invalid={fieldState.invalid}>
                  <FieldLabel htmlFor={field.name}>Termin</FieldLabel>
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
            <Controller
              name="status"
              control={form.control}
              render={({ field }) => (
                <Field>
                  <FieldLabel htmlFor={field.name}>Status</FieldLabel>
                  <Select value={field.value} onValueChange={field.onChange}>
                    <SelectTrigger id={field.name} className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {ACTION_STATUSES.map((status) => (
                        <SelectItem key={status} value={status}>
                          {actionStatusLabels[status]}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Field>
              )}
            />
          </div>
          {agendaItems.length > 0 ? (
            <Controller
              name="agendaItemId"
              control={form.control}
              render={({ field }) => (
                <Field>
                  <FieldLabel htmlFor={field.name}>
                    Dotyczy punktu agendy
                  </FieldLabel>
                  <Select
                    value={
                      field.value === "" || field.value === undefined
                        ? NO_AGENDA_ITEM
                        : field.value
                    }
                    onValueChange={(value) => {
                      field.onChange(value === NO_AGENDA_ITEM ? "" : value);
                    }}
                  >
                    <SelectTrigger id={field.name} className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={NO_AGENDA_ITEM}>Żadnego</SelectItem>
                      {agendaItems.map((agendaItem) => (
                        <SelectItem key={agendaItem.id} value={agendaItem.id}>
                          {agendaItem.title}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Field>
              )}
            />
          ) : null}
          <DialogFooter>
            <DialogClose asChild>
              <Button type="button" variant="outline">
                <X data-icon="inline-start" />
                Anuluj
              </Button>
            </DialogClose>
            <Button type="submit" disabled={form.formState.isSubmitting}>
              <Save data-icon="inline-start" />
              {form.formState.isSubmitting ? "Zapisuję…" : "Zapisz"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
