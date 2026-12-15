"use client";
import { zodResolver } from "@hookform/resolvers/zod";
import { Save, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { Controller, useForm } from "react-hook-form";

import {
  createPermissionGroup,
  updatePermissionGroup,
} from "@/actions/permission-groups";
import { Button } from "@/components/ui/button";
import {
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Field,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { handleFormSubmit } from "@/lib/form-submit";
import type { RoleSettingsAccess } from "@/lib/roles/access";
import type { PermissionGroupFormValues } from "@/lib/schemas/permission-groups";
import { permissionGroupFormSchema } from "@/lib/schemas/permission-groups";
import { showActionError } from "@/lib/show-action-error";

export function PermissionGroupForm({
  settingsAccess,
  group,
  onSaved,
}: {
  settingsAccess: RoleSettingsAccess;
  group?: { id: string; name: string; description: string | null };
  onSaved: () => void;
}) {
  const editable =
    group === undefined ||
    (settingsAccess.groups[group.id]?.update.allowed ?? false);
  const router = useRouter();
  const form = useForm<PermissionGroupFormValues>({
    resolver: zodResolver(permissionGroupFormSchema),
    defaultValues: {
      name: group?.name ?? "",
      description: group?.description ?? "",
    },
  });

  async function onSubmit(values: PermissionGroupFormValues) {
    try {
      await (group === undefined
        ? createPermissionGroup(values)
        : updatePermissionGroup(group.id, values));
      form.reset();
      onSaved();
    } catch (error) {
      showActionError(error);
      router.refresh();
    }
  }

  return (
    <DialogContent>
      <DialogHeader>
        <DialogTitle>
          {group === undefined ? "Nowa grupa uprawnień" : "Edytuj grupę"}
        </DialogTitle>
        <DialogDescription>
          Sama nazwa i opis — konkretne uprawnienia zaznaczysz w macierzy po
          zapisaniu.
        </DialogDescription>
      </DialogHeader>
      <form onSubmit={handleFormSubmit(form, onSubmit)} noValidate>
        <FieldGroup>
          <Controller
            name="name"
            control={form.control}
            render={({ field, fieldState }) => (
              <Field data-invalid={fieldState.invalid}>
                <FieldLabel htmlFor={field.name}>Nazwa</FieldLabel>
                <Input
                  readOnly={!editable}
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
                <FieldLabel htmlFor={field.name}>Opis (opcjonalnie)</FieldLabel>
                <Input
                  readOnly={!editable}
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
          <DialogFooter>
            <DialogClose asChild>
              <Button type="button" variant="outline">
                <X aria-hidden="true" data-icon="inline-start" />
                Anuluj
              </Button>
            </DialogClose>
            <Button
              type="submit"
              disabled={!editable || form.formState.isSubmitting}
            >
              <Save aria-hidden="true" data-icon="inline-start" />
              Zapisz
            </Button>
          </DialogFooter>
        </FieldGroup>
      </form>
    </DialogContent>
  );
}
