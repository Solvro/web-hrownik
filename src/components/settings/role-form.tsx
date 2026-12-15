"use client";
import { zodResolver } from "@hookform/resolvers/zod";
import { Save, X } from "lucide-react";
import { useRouter } from "next/navigation";
import type { ReactNode } from "react";
import { Controller, useForm } from "react-hook-form";

import { createRoleDefinition, updateRoleDefinition } from "@/actions/roles";
import { MultiSelect } from "@/components/multi-select";
import {
  RoleReadOnly,
  useRoleAuthority,
} from "@/components/roles/role-authority-provider";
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
import { handleFormSubmit } from "@/lib/form-submit";
import type { RoleDefinitionFormValues } from "@/lib/schemas/roles";
import { roleDefinitionFormSchema } from "@/lib/schemas/roles";
import { showActionError } from "@/lib/show-action-error";

const scopeLabels = {
  board: "Zarząd",
  section: "Sekcja",
  project_team: "Zespół projektu",
  project: "Projekt",
} as const;

export interface RoleDefinitionData {
  id: string;
  scope: "board" | "section" | "project_team" | "project";
  name: string;
  permissionGroupIds: string[];
}

export function RoleForm({
  role,
  permissionGroups,
  onSaved,
  accessCard,
}: {
  role?: RoleDefinitionData;
  permissionGroups: { id: string; name: string }[];
  onSaved: () => void;
  /** „Dostępy" of an existing role (rules on the platforms). */
  accessCard?: ReactNode;
}) {
  const { hints } = useRoleAuthority();
  const router = useRouter();
  const form = useForm<RoleDefinitionFormValues>({
    resolver: zodResolver(roleDefinitionFormSchema),
    defaultValues: {
      scope: role?.scope ?? "board",
      name: role?.name ?? "",
      permissionGroupIds: role?.permissionGroupIds ?? [],
    },
  });

  async function onSubmit(values: RoleDefinitionFormValues) {
    try {
      await (role === undefined
        ? createRoleDefinition(values)
        : updateRoleDefinition(role.id, values));
      form.reset();
      onSaved();
    } catch (error) {
      showActionError(error);
      router.refresh();
    }
  }

  return (
    <DialogContent className="max-h-[90dvh] overflow-y-auto">
      <DialogHeader>
        <DialogTitle>
          {role === undefined ? "Nowa rola" : "Edytuj rolę"}
        </DialogTitle>
        <DialogDescription>
          Rola to sama nazwa — o tym, co dzięki niej można zrobić, decydują
          grupy uprawnień, do których należy.
        </DialogDescription>
      </DialogHeader>
      <form onSubmit={handleFormSubmit(form, onSubmit)} noValidate>
        <RoleReadOnly
          locked={
            role !== undefined &&
            !(hints?.manageableRoleIds.includes(role.id) ?? false)
          }
        >
          <FieldGroup>
            <Controller
              name="name"
              control={form.control}
              render={({ field, fieldState }) => (
                <Field data-invalid={fieldState.invalid}>
                  <FieldLabel htmlFor={field.name}>Nazwa</FieldLabel>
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
              name="scope"
              control={form.control}
              render={({ field, fieldState }) => (
                <Field data-invalid={fieldState.invalid}>
                  <FieldLabel htmlFor={field.name}>Zakres</FieldLabel>
                  <Select value={field.value} onValueChange={field.onChange}>
                    <SelectTrigger id={field.name}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {Object.entries(scopeLabels).map(([value, label]) => (
                        <SelectItem key={value} value={value}>
                          {label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <FieldDescription>
                    Zarząd i sekcja przypisywane są członkom bezpośrednio;
                    zespół projektu — w zespołach, a projekt — do całego
                    projektu.
                  </FieldDescription>
                </Field>
              )}
            />
            <Controller
              name="permissionGroupIds"
              control={form.control}
              render={({ field }) => (
                <Field>
                  <FieldLabel>Grupy uprawnień</FieldLabel>
                  <MultiSelect
                    options={permissionGroups
                      .filter(
                        (group) =>
                          hints?.attachableGroupIds.includes(group.id) ?? false,
                      )
                      .map((group) => ({
                        value: group.id,
                        label: group.name,
                      }))}
                    value={field.value}
                    onChange={field.onChange}
                    placeholder="Brak grup"
                  />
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
              <Button type="submit" disabled={form.formState.isSubmitting}>
                <Save aria-hidden="true" data-icon="inline-start" />
                Zapisz
              </Button>
            </DialogFooter>
          </FieldGroup>
        </RoleReadOnly>
      </form>
      {accessCard}
    </DialogContent>
  );
}
