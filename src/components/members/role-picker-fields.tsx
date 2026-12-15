"use client";

import { useId } from "react";
import type { FieldErrors } from "react-hook-form";

import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { AssignmentDecisions } from "@/lib/roles/access";
import type { RoleAssignmentDraft } from "@/lib/schemas/roles";
import { showActionError } from "@/lib/show-action-error";

export interface RoleDefinitionOption {
  id: string;
  name: string;
  scope: "section" | "project_team" | "project" | "board";
}

const scopeLabels: Record<RoleDefinitionOption["scope"], string> = {
  board: "Zarząd",
  section: "Sekcja",
  project_team: "Zespół projektu",
  project: "Projekt",
};

const scopeOrder = ["board", "section"] as const;

export function RolePickerFields({
  roleDefinitions,
  boardTerms,
  sections,
  value,
  onChange,
  errors,
  allowedRoleIds,
  access,
}: {
  roleDefinitions: RoleDefinitionOption[];
  boardTerms: { id: string; name: string }[];
  sections: { id: string; name: string }[];
  value: RoleAssignmentDraft;
  onChange: (value: RoleAssignmentDraft) => void;
  allowedRoleIds: string[];
  access?: AssignmentDecisions;
  errors?: FieldErrors<RoleAssignmentDraft>;
}) {
  const id = useId();
  const selectedRole = roleDefinitions.find(
    (role) => role.id === value.roleDefinitionId,
  );

  return (
    <div className="flex flex-1 flex-wrap gap-2">
      <Field
        data-invalid={errors?.roleDefinitionId !== undefined}
        className="min-w-40 flex-1 gap-1"
      >
        <FieldLabel className="sr-only" htmlFor={`${id}-roleDefinitionId`}>
          Rola
        </FieldLabel>
        <Select
          disabled={access !== undefined && !access.change.allowed}
          value={value.roleDefinitionId}
          onValueChange={(roleDefinitionId) => {
            onChange({ roleDefinitionId });
          }}
        >
          <SelectTrigger
            id={`${id}-roleDefinitionId`}
            className="w-full"
            aria-label="Rola"
            aria-invalid={errors?.roleDefinitionId !== undefined}
          >
            <SelectValue placeholder="Wybierz rolę" />
          </SelectTrigger>
          <SelectContent>
            {scopeOrder.map((scope) => {
              const options = roleDefinitions.filter(
                (role) =>
                  role.scope === scope &&
                  (role.id === value.roleDefinitionId ||
                    allowedRoleIds.includes(role.id)),
              );
              return options.length === 0 ? null : (
                <SelectGroup key={scope}>
                  <SelectLabel>{scopeLabels[scope]}</SelectLabel>
                  {options.map((role) => (
                    <SelectItem
                      key={role.id}
                      value={role.id}
                      disabled={!allowedRoleIds.includes(role.id)}
                    >
                      {role.name}
                    </SelectItem>
                  ))}
                </SelectGroup>
              );
            })}
          </SelectContent>
        </Select>
        <FieldError errors={[errors?.roleDefinitionId]} />
      </Field>

      {selectedRole?.scope === "board" ? (
        <Field
          data-invalid={errors?.boardTermId !== undefined}
          className="min-w-40 flex-1 gap-1"
        >
          <FieldLabel className="sr-only" htmlFor={`${id}-boardTermId`}>
            Kadencja
          </FieldLabel>
          <Select
            disabled={access !== undefined && !access.target.allowed}
            value={value.boardTermId ?? ""}
            onValueChange={(boardTermId) => {
              onChange({ ...value, boardTermId });
            }}
          >
            <SelectTrigger
              id={`${id}-boardTermId`}
              className="w-full"
              aria-label="Kadencja"
              aria-invalid={errors?.boardTermId !== undefined}
            >
              <SelectValue placeholder="Wybierz kadencję" />
            </SelectTrigger>
            <SelectContent>
              {boardTerms.map((term) => (
                <SelectItem key={term.id} value={term.id}>
                  {term.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <FieldError errors={[errors?.boardTermId]} />
        </Field>
      ) : null}

      {selectedRole?.scope === "section" ? (
        <Field
          data-invalid={errors?.sectionId !== undefined}
          className="min-w-40 flex-1 gap-1"
        >
          <FieldLabel className="sr-only" htmlFor={`${id}-sectionId`}>
            Sekcja
          </FieldLabel>
          <Select
            disabled={access !== undefined && !access.target.allowed}
            value={value.sectionId ?? ""}
            onValueChange={(sectionId) => {
              onChange({ ...value, sectionId });
            }}
          >
            <SelectTrigger
              id={`${id}-sectionId`}
              className="w-full"
              aria-label="Sekcja"
              aria-invalid={errors?.sectionId !== undefined}
            >
              <SelectValue placeholder="Wybierz sekcję" />
            </SelectTrigger>
            <SelectContent>
              {sections.map((section) => (
                <SelectItem key={section.id} value={section.id}>
                  {section.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <FieldError errors={[errors?.sectionId]} />
        </Field>
      ) : null}

      <Field
        data-invalid={errors?.startedAt !== undefined}
        className="w-40 gap-1"
      >
        <FieldLabel className="sr-only" htmlFor={`${id}-startedAt`}>
          Data objęcia roli
        </FieldLabel>
        <Input
          disabled={access !== undefined && !access.startDate.allowed}
          id={`${id}-startedAt`}
          aria-invalid={errors?.startedAt !== undefined}
          type="date"
          value={value.startedAt ?? ""}
          onChange={(event) => {
            onChange({ ...value, startedAt: event.target.value });
          }}
          aria-label="Data objęcia roli"
          className="w-40"
        />
        <FieldError errors={[errors?.startedAt]} />
      </Field>
      <Field
        data-invalid={errors?.endedAt !== undefined}
        className="w-40 gap-1"
      >
        <FieldLabel className="sr-only" htmlFor={`${id}-endedAt`}>
          Data zakończenia roli
        </FieldLabel>
        <Input
          disabled={access !== undefined && !access.end.allowed}
          id={`${id}-endedAt`}
          aria-invalid={errors?.endedAt !== undefined}
          type="date"
          value={value.endedAt ?? ""}
          onChange={(event) => {
            if (
              event.target.value === "" &&
              access?.reactivate.allowed === false
            ) {
              showActionError(new Error(access.reactivate.reason));
              return;
            }
            onChange({ ...value, endedAt: event.target.value });
          }}
          aria-label="Data zakończenia roli"
          className="w-40"
        />
        <FieldError errors={[errors?.endedAt]} />
      </Field>
    </div>
  );
}
