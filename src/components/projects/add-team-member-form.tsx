"use client";
import { zodResolver } from "@hookform/resolvers/zod";
import { Plus } from "lucide-react";
import { Controller, useForm } from "react-hook-form";

import { Button } from "@/components/ui/button";
import { Combobox } from "@/components/ui/combobox";
import {
  Field,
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
import { handleFormSubmit } from "@/lib/form-submit";
import type { RoleAssignmentAccess } from "@/lib/roles/access";
import { allowedRoleIds } from "@/lib/roles/access";
import { addTeamMemberSchema } from "@/lib/schemas/projects";
import type { AddTeamMemberFormValues } from "@/lib/schemas/projects";

export function AddTeamMemberForm({
  assignmentAccess,
  members,
  roleDefinitions,
  disabled = false,
  onSubmit,
}: {
  assignmentAccess: RoleAssignmentAccess;
  members: { id: string; fullName: string }[];
  roleDefinitions: { id: string; name: string }[];
  disabled?: boolean;
  onSubmit: (values: AddTeamMemberFormValues) => Promise<void>;
}) {
  const form = useForm<AddTeamMemberFormValues>({
    resolver: zodResolver(addTeamMemberSchema),
    defaultValues: {
      memberId: "",
      roleDefinitionId: "",
    },
  });

  const targetMemberId = form.watch("memberId");

  return (
    <form
      noValidate
      onSubmit={handleFormSubmit(form, onSubmit)}
      className="grid gap-3"
    >
      <FieldGroup className="gap-3">
        <Controller
          name="memberId"
          control={form.control}
          render={({ field, fieldState }) => (
            <Field data-invalid={fieldState.invalid}>
              <FieldLabel htmlFor="team-member-memberId">
                Członek zespołu
              </FieldLabel>
              <Combobox
                id="team-member-memberId"
                options={members.map((member) => ({
                  value: member.id,
                  label: member.fullName,
                }))}
                value={field.value}
                onValueChange={(value) => {
                  field.onChange(value);
                  form.setValue("roleDefinitionId", "");
                }}
                disabled={disabled || form.formState.isSubmitting}
                placeholder="Wybierz członka"
                aria-invalid={fieldState.invalid}
              />
              {fieldState.invalid ? (
                <FieldError errors={[fieldState.error]} />
              ) : null}
            </Field>
          )}
        />
        <Controller
          name="roleDefinitionId"
          control={form.control}
          render={({ field, fieldState }) => (
            <Field data-invalid={fieldState.invalid}>
              <FieldLabel htmlFor="team-member-roleDefinitionId">
                Rola projektowa
              </FieldLabel>
              <Select
                value={field.value}
                onValueChange={field.onChange}
                disabled={disabled || form.formState.isSubmitting}
              >
                <SelectTrigger
                  id="team-member-roleDefinitionId"
                  className="w-full"
                  aria-invalid={fieldState.invalid}
                >
                  <SelectValue placeholder="Wybierz rolę" />
                </SelectTrigger>
                <SelectContent>
                  {roleDefinitions
                    .filter((role) =>
                      allowedRoleIds(assignmentAccess, targetMemberId).includes(
                        role.id,
                      ),
                    )
                    .map((role) => (
                      <SelectItem key={role.id} value={role.id}>
                        {role.name}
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
      </FieldGroup>
      <div className="flex justify-end">
        <Button
          type="submit"
          disabled={disabled || form.formState.isSubmitting}
        >
          <Plus aria-hidden="true" data-icon="inline-start" />
          Dodaj
        </Button>
      </div>
    </form>
  );
}
