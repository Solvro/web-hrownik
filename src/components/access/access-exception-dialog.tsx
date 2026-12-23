"use client";
import { zodResolver } from "@hookform/resolvers/zod";
import { Plus, X } from "lucide-react";
import { useRouter } from "next/navigation";
import type { ReactNode } from "react";
import { useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { toast } from "sonner";

import { createAccessException } from "@/actions/access";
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
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { ROOT_TARGET_KIND } from "@/lib/access/catalog";
import { EXCEPTION_KIND_LABELS } from "@/lib/access/describe";
import type { AccessProviderKey } from "@/lib/access/types";
import type { AccessTargetRow } from "@/lib/access/views";
import { handleFormSubmit } from "@/lib/form-submit";
import type { AccessExceptionFormValues } from "@/lib/schemas/access";
import {
  accessExceptionFormSchema,
  accessExceptionKindOptions,
} from "@/lib/schemas/access";
import { showActionError } from "@/lib/show-action-error";

/**
 * Adds a deliberate exception: keep an existing access (e.g. the club's
 * supervisor, bots) or don't grant it. For a member or for one account.
 */
export function AccessExceptionDialog({
  provider,
  targets,
  members,
  defaults,
  trigger,
}: {
  provider: AccessProviderKey;
  targets: AccessTargetRow[];
  members: { id: string; fullName: string }[];
  defaults?: Partial<AccessExceptionFormValues>;
  trigger: ReactNode;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const rootTarget = targets.find(
    (target) => target.kind === ROOT_TARGET_KIND[provider],
  );
  const defaultValues: AccessExceptionFormValues = {
    provider,
    externalAccountId: "",
    memberId: "",
    // A platform without a root target (shared drives) has only drives.
    targetKind: rootTarget?.kind ?? ROOT_TARGET_KIND[provider] ?? "drive",
    targetId: rootTarget?.externalId ?? "",
    kind: "keep",
    reason: "",
    expiresAt: "",
    ...defaults,
  };
  const form = useForm<AccessExceptionFormValues>({
    resolver: zodResolver(accessExceptionFormSchema),
    defaultValues,
  });
  const fixedAccount =
    defaults?.externalAccountId !== undefined &&
    defaults.externalAccountId !== "";

  async function onSubmit(values: AccessExceptionFormValues) {
    try {
      await createAccessException(values);
      toast.success("Dodano wyjątek");
      setOpen(false);
      router.refresh();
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
          <DialogTitle>Nowy wyjątek</DialogTitle>
          <DialogDescription>
            Wyjątek niczego nie nadaje. Może tylko zachować dostęp albo
            wstrzymać jego nadanie.
          </DialogDescription>
        </DialogHeader>
        <form noValidate onSubmit={handleFormSubmit(form, onSubmit)}>
          <FieldGroup>
            {fixedAccount ? null : (
              <Controller
                name="memberId"
                control={form.control}
                render={({ field, fieldState }) => (
                  <Field data-invalid={fieldState.invalid}>
                    <FieldLabel htmlFor={field.name}>Członek</FieldLabel>
                    <Combobox
                      id={field.name}
                      aria-invalid={fieldState.invalid}
                      options={members.map((member) => ({
                        value: member.id,
                        label: member.fullName,
                      }))}
                      value={field.value ?? ""}
                      onValueChange={field.onChange}
                      placeholder="Wybierz członka"
                    />
                    {fieldState.invalid ? (
                      <FieldError errors={[fieldState.error]} />
                    ) : null}
                  </Field>
                )}
              />
            )}
            <Controller
              name="kind"
              control={form.control}
              render={({ field }) => (
                <Field>
                  <FieldLabel htmlFor={field.name}>Rodzaj</FieldLabel>
                  <Select value={field.value} onValueChange={field.onChange}>
                    <SelectTrigger id={field.name}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {accessExceptionKindOptions.map((kind) => (
                        <SelectItem key={kind} value={kind}>
                          {EXCEPTION_KIND_LABELS[kind]}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Field>
              )}
            />
            <Controller
              name="targetId"
              control={form.control}
              render={({ field, fieldState }) => (
                <Field data-invalid={fieldState.invalid}>
                  <FieldLabel htmlFor={field.name}>Cel</FieldLabel>
                  <Combobox
                    id={field.name}
                    aria-invalid={fieldState.invalid}
                    options={targets.map((target) => ({
                      value: `${target.kind}|${target.externalId}`,
                      label:
                        target.kind === ROOT_TARGET_KIND[provider]
                          ? `${target.label} (cała platforma)`
                          : target.label,
                    }))}
                    value={`${form.watch("targetKind")}|${field.value}`}
                    onValueChange={(value) => {
                      const [kind, ...id] = value.split("|");
                      const target = targets.find(
                        (row) =>
                          row.kind === kind && row.externalId === id.join("|"),
                      );
                      if (target !== undefined) {
                        form.setValue("targetKind", target.kind);
                        field.onChange(target.externalId);
                      }
                    }}
                  />
                  {fieldState.invalid ? (
                    <FieldError errors={[fieldState.error]} />
                  ) : null}
                </Field>
              )}
            />
            <Controller
              name="reason"
              control={form.control}
              render={({ field, fieldState }) => (
                <Field data-invalid={fieldState.invalid}>
                  <FieldLabel htmlFor={field.name}>Powód</FieldLabel>
                  <Textarea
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
              name="expiresAt"
              control={form.control}
              render={({ field, fieldState }) => (
                <Field data-invalid={fieldState.invalid}>
                  <FieldLabel htmlFor={field.name}>Ważny do</FieldLabel>
                  <Input
                    {...field}
                    value={field.value ?? ""}
                    id={field.name}
                    type="date"
                    aria-invalid={fieldState.invalid}
                  />
                  <FieldDescription>
                    Zostaw puste, jeśli bezterminowo.
                  </FieldDescription>
                  {fieldState.invalid ? (
                    <FieldError errors={[fieldState.error]} />
                  ) : null}
                </Field>
              )}
            />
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
              <Plus aria-hidden="true" data-icon="inline-start" />
              Dodaj wyjątek
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
