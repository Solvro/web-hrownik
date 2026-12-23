"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { Pencil, Plus, Save, X } from "lucide-react";
import { useState } from "react";
import { Controller, useForm } from "react-hook-form";

import { addAgendaItem, updateAgendaItem } from "@/actions/meetings";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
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
import { Textarea } from "@/components/ui/textarea";
import { handleFormSubmit } from "@/lib/form-submit";
import type { AgendaItemFormValues } from "@/lib/schemas/meetings";
import { agendaItemFormSchema } from "@/lib/schemas/meetings";

import { PersonSelect } from "./person-select";

const emptyValues: AgendaItemFormValues = {
  title: "",
  description: "",
  ownerMemberId: "",
  decisionNotes: "",
  needsFollowUp: false,
};

export function AgendaItemDialog({
  meetingId,
  item,
  people,
}: {
  meetingId: string;
  /** Set when editing. */
  item?: { id: string; values: AgendaItemFormValues };
  people: { id: string; fullName: string }[];
}) {
  const [open, setOpen] = useState(false);
  const form = useForm<AgendaItemFormValues>({
    resolver: zodResolver(agendaItemFormSchema),
    defaultValues: item?.values ?? emptyValues,
  });

  async function onSubmit(values: AgendaItemFormValues) {
    if (item === undefined) {
      await addAgendaItem(meetingId, values);
      form.reset(emptyValues);
    } else {
      await updateAgendaItem(item.id, values);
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
            Dodaj punkt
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
            {item === undefined ? "Nowy punkt agendy" : "Edytuj punkt agendy"}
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
                <FieldLabel htmlFor={field.name}>Temat</FieldLabel>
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
            render={({ field }) => (
              <Field>
                <FieldLabel htmlFor={field.name}>
                  Osoba prowadząca punkt
                </FieldLabel>
                <PersonSelect
                  id={field.name}
                  people={people}
                  value={field.value ?? ""}
                  onChange={field.onChange}
                  allowEmpty
                />
              </Field>
            )}
          />
          <Controller
            name="decisionNotes"
            control={form.control}
            render={({ field, fieldState }) => (
              <Field data-invalid={fieldState.invalid}>
                <FieldLabel htmlFor={field.name}>
                  Decyzje i ustalenia
                </FieldLabel>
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
            name="needsFollowUp"
            control={form.control}
            render={({ field }) => (
              <Field orientation="horizontal">
                <Checkbox
                  id={field.name}
                  checked={field.value}
                  onCheckedChange={(checked) => {
                    field.onChange(checked === true);
                  }}
                />
                <FieldLabel htmlFor={field.name}>
                  Ta decyzja wymaga dalszych działań
                </FieldLabel>
              </Field>
            )}
          />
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
