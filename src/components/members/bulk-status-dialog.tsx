"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { Check, UserCog } from "lucide-react";
import { useState } from "react";
import { Controller, useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";

import {
  previewBulkMemberStatus,
  updateBulkMemberStatus,
} from "@/actions/members";
import { useAccessConfirmedSubmit } from "@/components/access/use-access-confirmed-submit";
import { memberStatusLabels } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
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
import { Spinner } from "@/components/ui/spinner";
import { handleFormSubmit } from "@/lib/form-submit";
import { declineNumeric } from "@/lib/polish";
import type {
  MemberBulkStatusFormValues,
  MemberStatus,
} from "@/lib/schemas/members";
import {
  memberBulkStatusFormSchema,
  memberStatusOptions,
} from "@/lib/schemas/members";
import { showActionError } from "@/lib/show-action-error";

/** Picks the new status of the selected people and saves it for all of them. */
export function BulkStatusDialog({
  members,
  disabled,
  onSaved,
}: {
  members: readonly { id: string; status: MemberStatus }[];
  disabled: boolean;
  onSaved: () => void;
}) {
  const [open, setOpen] = useState(false);
  const confirmAccess = useAccessConfirmedSubmit();
  const form = useForm<MemberBulkStatusFormValues>({
    resolver: zodResolver(memberBulkStatusFormSchema),
  });
  const status = useWatch({ control: form.control, name: "status" });
  // Not picked yet on a fresh form, whatever the type says.
  const picked = status as MemberStatus | undefined;
  const unchanged = members.filter((row) => row.status === picked).length;
  const nothingToChange = unchanged === members.length;

  async function onSubmit(values: MemberBulkStatusFormValues) {
    const input = { ...values, memberIds: members.map(({ id }) => id) };
    try {
      const saved = await confirmAccess.run({
        preview: async () => previewBulkMemberStatus(input),
        commit: async (approved) => updateBulkMemberStatus(input, approved),
        title: "Zmiany dostępów po zmianie statusu",
        byMember: true,
      });
      if (saved === null) {
        return;
      }
      toast.success(
        `Zmieniono status: ${declineNumeric(saved.changed, "osoba")}`,
        saved.unchanged === 0
          ? undefined
          : {
              description: `Bez zmian, bo miały już ten status: ${declineNumeric(saved.unchanged, "osoba")}.`,
            },
      );
      setOpen(false);
      onSaved();
    } catch (error) {
      showActionError(error);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (form.formState.isSubmitting) {
          return;
        }
        setOpen(next);
        if (next) {
          form.reset();
        }
      }}
    >
      <DialogTrigger asChild>
        <Button type="button" disabled={disabled}>
          <UserCog aria-hidden="true" data-icon="inline-start" />
          Zmień status
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Zmień status zaznaczonym</DialogTitle>
          <DialogDescription>
            Nowy status dostaną wszystkie zaznaczone osoby (
            {declineNumeric(members.length, "osoba")}). Jeśli zmiana wpłynie na
            Discorda lub GitHuba, przed zapisaniem pokażemy, co się stanie.
          </DialogDescription>
        </DialogHeader>
        <form
          noValidate
          onSubmit={handleFormSubmit(form, onSubmit)}
          className="space-y-6"
        >
          <FieldGroup>
            <Controller
              name="status"
              control={form.control}
              render={({ field, fieldState }) => (
                <Field data-invalid={fieldState.invalid}>
                  <FieldLabel htmlFor={field.name}>Nowy status</FieldLabel>
                  <Select value={picked ?? ""} onValueChange={field.onChange}>
                    <SelectTrigger
                      id={field.name}
                      ref={field.ref}
                      aria-invalid={fieldState.invalid}
                    >
                      <SelectValue placeholder="Wybierz status" />
                    </SelectTrigger>
                    <SelectContent>
                      {memberStatusOptions.map((option) => (
                        <SelectItem key={option} value={option}>
                          {memberStatusLabels[option]}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {picked === undefined || unchanged === 0 ? null : (
                    <FieldDescription>
                      {nothingToChange
                        ? "Wszystkie zaznaczone osoby mają już ten status."
                        : `Ten status ma już ${declineNumeric(unchanged, "osoba")} z zaznaczonych. Zmienimy pozostałe.`}
                    </FieldDescription>
                  )}
                  {fieldState.invalid ? (
                    <FieldError errors={[fieldState.error]} />
                  ) : null}
                </Field>
              )}
            />
          </FieldGroup>
          <DialogFooter>
            <Button
              type="submit"
              disabled={form.formState.isSubmitting || nothingToChange}
            >
              {form.formState.isSubmitting ? (
                <Spinner data-icon="inline-start" />
              ) : (
                <Check aria-hidden="true" data-icon="inline-start" />
              )}
              Zapisz
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
