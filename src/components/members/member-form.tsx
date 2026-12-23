"use client";
import { zodResolver } from "@hookform/resolvers/zod";
import { Check, Plus, Save, Trash2, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { startTransition, useRef, useState } from "react";
import { Controller, useFieldArray, useForm } from "react-hook-form";
import type { Resolver, ResolverOptions } from "react-hook-form";

import {
  createMember,
  findDiscordAccountsForNewMember,
  previewCreateMember,
  previewUpdateMember,
  updateMember,
} from "@/actions/members";
import { useAccessConfirmedSubmit } from "@/components/access/use-access-confirmed-submit";
import { DiscordAccountHint } from "@/components/members/discord-account-hint";
import type { RoleDefinitionOption } from "@/components/members/role-picker-fields";
import { RolePickerFields } from "@/components/members/role-picker-fields";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Combobox } from "@/components/ui/combobox";
import { DisabledReason } from "@/components/ui/disabled-reason";
import {
  Field,
  FieldContent,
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
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { UnsavedChangesGuard } from "@/components/unsaved-changes-guard";
import { useSyncedDefaults } from "@/components/use-synced-defaults";
import type { DiscordLookupResult } from "@/lib/access/discord-lookup";
import { handleFormSubmit } from "@/lib/form-submit";
import type { RoleAssignmentAccess } from "@/lib/roles/access";
import { allowedRoleIds, assignmentDecisions } from "@/lib/roles/access";
import type {
  MemberFormInput,
  MemberFormValues,
  MemberSelfEditValues,
} from "@/lib/schemas/members";
import {
  activeRoleKey,
  memberFormSchema,
  memberFormSchemaFor,
  memberSelfEditSchema,
  memberStatusOptions,
  studyYearOptions,
} from "@/lib/schemas/members";
import { showActionError } from "@/lib/show-action-error";

const emptySelectValue = "__empty";

function RequiredMark() {
  return (
    <span className="text-destructive" aria-hidden="true">
      *
    </span>
  );
}

const studyDegreeOptions = [
  { value: "1DEGREE", label: "I stopień" },
  { value: "2DEGREE", label: "II stopień" },
] as const;

const memberStatusLabels: Record<(typeof memberStatusOptions)[number], string> =
  {
    new: "nowy",
    active: "aktywny",
    inactive: "nieaktywny",
    honorary: "honorowy",
  };

export function MemberForm({
  assignmentAccess,
  mode,
  memberId,
  fullAccess,
  isOwnProfile = false,
  discordLookup = false,
  sections,
  roleDefinitions,
  boardTerms,
  memberOptions,
  universityInfoOptions,
  defaultValues,
}: {
  assignmentAccess: RoleAssignmentAccess;
  mode: "create" | "edit";
  memberId?: string;
  fullAccess: boolean;
  /** Members (the board too) can't change their own Discord link. */
  isOwnProfile?: boolean;
  /** Create form: look the typed Discord name up on the scanned server. */
  discordLookup?: boolean;
  sections: { id: string; name: string }[];
  roleDefinitions: RoleDefinitionOption[];
  boardTerms: { id: string; name: string }[];
  memberOptions: { id: string; fullName: string }[];
  universityInfoOptions: {
    departments: { id: string; value: string; label: string }[];
    fieldsOfStudy: {
      id: string;
      value: string;
      label: string;
      department: string;
      studiesType: string;
    }[];
  };
  defaultValues: MemberFormInput;
}) {
  const router = useRouter();
  const [submitSuccess, setSubmitSuccess] = useState(false);
  const [discordMatch, setDiscordMatch] = useState<
    (DiscordLookupResult & { canLink: boolean }) | null
  >(null);
  const lookupToken = useRef(0);
  // The name the shown result belongs to; the same name is never looked up twice.
  const lookedUpName = useRef<string | null>(null);
  const confirmAccess = useAccessConfirmedSubmit();

  const memberSelfEditResolver: Resolver<
    MemberFormInput,
    unknown,
    MemberSelfEditValues
  > = async (values, context, options) =>
    await zodResolver(memberSelfEditSchema)(values, context, {
      ...options,
      // The schema only knows this subset of the full form's field paths.
      // The resolver only needs refs for paths it reports, all of which are
      // present in this superset of the form values.
      names: undefined,
    } as ResolverOptions<MemberSelfEditValues>);
  const resolver: Resolver<
    MemberFormInput,
    unknown,
    MemberFormValues | MemberSelfEditValues
  > = fullAccess
    ? zodResolver(
        memberFormSchemaFor(
          new Map(roleDefinitions.map((role) => [role.id, role.scope])),
          countWithoutSection(defaultValues.roleAssignments),
          repeatedRoleKeys(defaultValues.roleAssignments),
        ),
      )
    : memberSelfEditResolver;
  const form = useForm<
    MemberFormInput,
    unknown,
    MemberFormValues | MemberSelfEditValues
  >({
    // Board fields are absent from a self-edit form, so they must not be
    // required by its resolver. The self schema also strips them from output.
    resolver,
    defaultValues,
  });
  useSyncedDefaults(
    form,
    defaultValues,
    `${defaultValues.loadedUpdatedAt ?? ""}|${defaultValues.roleAssignmentsVersion ?? ""}`,
  );
  const hasUnsavedChanges =
    form.formState.isDirty && !form.formState.isSubmitting;
  const emailsErrorMessage =
    form.formState.errors.emails?.root?.message ??
    form.formState.errors.emails?.message;
  const emailFields = useFieldArray({ control: form.control, name: "emails" });
  const roleFields = useFieldArray({
    control: form.control,
    name: "roleAssignments",
  });
  const [studyDegree, setStudyDegree] = useState<string>(() => {
    const year = defaultValues.studyYear;
    if (year !== undefined && year !== "") {
      if (year.includes("inżynierski")) {
        return "1DEGREE";
      }
      if (year.includes("magisterski")) {
        return "2DEGREE";
      }
    }
    return "";
  });
  const selectedDepartment = form.watch("studyDepartment");
  const fieldOptions = universityInfoOptions.fieldsOfStudy.filter(
    (field) =>
      (selectedDepartment === undefined ||
        selectedDepartment === "" ||
        field.department === selectedDepartment) &&
      (studyDegree === "" || field.studiesType === studyDegree),
  );
  const yearOptions = studyYearOptions.filter(
    (year) =>
      studyDegree === "" ||
      (studyDegree === "1DEGREE" && year.includes("inżynierski")) ||
      (studyDegree === "2DEGREE" && year.includes("magisterski")),
  );

  async function onSubmit(
    submittedValues: MemberFormValues | MemberSelfEditValues,
  ) {
    setSubmitSuccess(false);
    const isStillHere = confirmAccess.trackPage();
    try {
      // Enter without leaving the field skips the blur: look the name up now
      // and let the person see the result before anything is saved.
      if (mode === "create" && (await lookupDiscord())) {
        return;
      }
      if (mode === "create") {
        const values = memberFormSchema.parse(submittedValues);
        const result = await confirmAccess.run({
          preview: async () => previewCreateMember(values),
          commit: async (approved) => createMember(values, approved),
        });
        if (result === null || !isStillHere()) {
          return;
        }
        form.reset(form.getValues());
        startTransition(() => {
          router.push(`/members/${result.id}`);
        });
      } else if (memberId !== undefined) {
        const updateValues = fullAccess
          ? memberFormSchema.parse(submittedValues)
          : memberSelfEditSchema.parse(submittedValues);
        const result = await confirmAccess.run({
          preview: async () => previewUpdateMember(memberId, updateValues),
          commit: async (approved) =>
            updateMember(memberId, updateValues, approved),
        });
        if (result === null || !isStillHere()) {
          return;
        }
        setSubmitSuccess(true);
        form.reset(form.getValues());
        startTransition(() => {
          router.push(`/members/${memberId}`);
        });
      }
    } catch (error) {
      console.error("MemberForm onSubmit error:", error);
      showActionError(error);
      router.refresh();
    }
  }

  function discordName() {
    return (form.getValues("discordHandleHint") ?? "").trim();
  }

  /** Typing makes the found account stale: forget it and ignore late answers. */
  function forgetDiscordMatch() {
    lookupToken.current += 1;
    lookedUpName.current = null;
    setDiscordMatch(null);
    form.setValue("discordAccountId", "");
  }

  /** Returns whether anything was found and is now shown for confirmation. */
  async function lookupDiscord(): Promise<boolean> {
    const handle = discordName();
    if (!discordLookup || mode !== "create" || handle === "") {
      return false;
    }
    if (lookedUpName.current === handle) {
      return false;
    }
    const token = ++lookupToken.current;
    try {
      const result = await findDiscordAccountsForNewMember(
        handle,
        form.getValues("fullName"),
      );
      if (token !== lookupToken.current) {
        return false;
      }
      lookedUpName.current = handle;
      setDiscordMatch(result);
      // Confirmed by default, like the other suggested actions.
      form.setValue(
        "discordAccountId",
        result.exact !== null && result.canLink ? result.exact.id : "",
      );
      return result.exact !== null || result.candidates.length > 0;
    } catch {
      // A hint only: failing to look up must not get in the way of saving.
      return false;
    }
  }

  function suggestStudentEmail(studentIndex: string) {
    if (mode !== "create" || !/^\d{6}$/.test(studentIndex.trim())) {
      return;
    }
    const studentEmail = `${studentIndex.trim()}@student.pwr.edu.pl`;
    const currentEmails = form.getValues("emails");
    const existingStudentEmailIndex = currentEmails.findIndex((email) =>
      email.email.toLowerCase().endsWith("@student.pwr.edu.pl"),
    );
    if (existingStudentEmailIndex === -1) {
      emailFields.append({ email: studentEmail, kind: "login" });
      return;
    }
    form.setValue(`emails.${existingStudentEmailIndex}.email`, studentEmail, {
      shouldDirty: true,
      shouldValidate: true,
    });
  }

  return (
    <form
      onSubmit={handleFormSubmit(form, onSubmit)}
      noValidate
      className="max-w-2xl"
    >
      <UnsavedChangesGuard when={hasUnsavedChanges} />
      <FieldSet disabled={form.formState.isSubmitting || submitSuccess}>
        <FieldGroup>
          {fullAccess ? (
            <>
              <Controller
                name="fullName"
                control={form.control}
                render={({ field, fieldState }) => (
                  <Field data-invalid={fieldState.invalid}>
                    <FieldLabel htmlFor={field.name}>
                      Imię i nazwisko <RequiredMark />
                    </FieldLabel>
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
                name="status"
                control={form.control}
                render={({ field, fieldState }) => (
                  <Field data-invalid={fieldState.invalid}>
                    <FieldLabel htmlFor={field.name}>
                      Status <RequiredMark />
                    </FieldLabel>
                    <Select value={field.value} onValueChange={field.onChange}>
                      <SelectTrigger
                        id={field.name}
                        aria-invalid={fieldState.invalid}
                      >
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {memberStatusOptions.map((status) => (
                          <SelectItem key={status} value={status}>
                            {memberStatusLabels[status]}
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
                name="parentId"
                control={form.control}
                render={({ field, fieldState }) => (
                  <Field data-invalid={fieldState.invalid}>
                    <FieldLabel htmlFor={field.name}>Rodzic</FieldLabel>
                    <Combobox
                      options={memberOptions
                        .filter((option) => option.id !== memberId)
                        .map((option) => ({
                          value: option.id,
                          label: option.fullName,
                        }))}
                      value={field.value ?? ""}
                      onValueChange={field.onChange}
                      placeholder="Wybierz rodzica"
                    />
                    <FieldDescription>
                      Osoba, która wprowadziła tego członka do koła.
                    </FieldDescription>
                    {fieldState.invalid ? (
                      <FieldError errors={[fieldState.error]} />
                    ) : null}
                  </Field>
                )}
              />
            </>
          ) : null}

          <Controller
            name="githubUsername"
            control={form.control}
            render={({ field, fieldState }) => (
              <Field data-invalid={fieldState.invalid}>
                <FieldLabel htmlFor={field.name}>GitHub</FieldLabel>
                <Input
                  {...field}
                  id={field.name}
                  placeholder="nazwa-uzytkownika"
                  disabled={!fullAccess}
                  aria-invalid={fieldState.invalid}
                />
                {fullAccess ? null : (
                  <FieldDescription>
                    Konto GitHub połączysz na swoim profilu.
                  </FieldDescription>
                )}
                {fieldState.invalid ? (
                  <FieldError errors={[fieldState.error]} />
                ) : null}
              </Field>
            )}
          />

          <Controller
            name="discordHandleHint"
            control={form.control}
            render={({ field, fieldState }) => (
              <Field data-invalid={fieldState.invalid}>
                <FieldLabel htmlFor={field.name}>
                  Nazwa użytkownika na Discordzie
                </FieldLabel>
                <Input
                  {...field}
                  id={field.name}
                  disabled={!fullAccess || isOwnProfile}
                  aria-invalid={fieldState.invalid}
                  onChange={(event) => {
                    field.onChange(event);
                    forgetDiscordMatch();
                  }}
                  onBlur={() => {
                    field.onBlur();
                    void lookupDiscord();
                  }}
                />
                <FieldDescription>
                  Ułatwia znalezienie konta na serwerze. Konto połączy zarząd.
                </FieldDescription>
                {discordMatch === null ? null : (
                  <DiscordAccountHint
                    result={discordMatch}
                    canLink={discordMatch.canLink}
                    checked={(form.watch("discordAccountId") ?? "") !== ""}
                    onCheckedChange={(checked) => {
                      form.setValue(
                        "discordAccountId",
                        checked && discordMatch.exact !== null
                          ? discordMatch.exact.id
                          : "",
                        { shouldDirty: true },
                      );
                    }}
                  />
                )}
                {fieldState.invalid ? (
                  <FieldError errors={[fieldState.error]} />
                ) : null}
              </Field>
            )}
          />

          <Controller
            name="facebookUrl"
            control={form.control}
            render={({ field, fieldState }) => (
              <Field data-invalid={fieldState.invalid}>
                <FieldLabel htmlFor={field.name}>Facebook</FieldLabel>
                <Input
                  {...field}
                  id={field.name}
                  placeholder="https://facebook.com/..."
                  aria-invalid={fieldState.invalid}
                />
                {fieldState.invalid ? (
                  <FieldError errors={[fieldState.error]} />
                ) : null}
              </Field>
            )}
          />

          <Controller
            name="linkedinUrl"
            control={form.control}
            render={({ field, fieldState }) => (
              <Field data-invalid={fieldState.invalid}>
                <FieldLabel htmlFor={field.name}>LinkedIn</FieldLabel>
                <Input
                  {...field}
                  id={field.name}
                  placeholder="https://linkedin.com/in/..."
                  aria-invalid={fieldState.invalid}
                />
                {fieldState.invalid ? (
                  <FieldError errors={[fieldState.error]} />
                ) : null}
              </Field>
            )}
          />

          <Controller
            name="instagramUrl"
            control={form.control}
            render={({ field, fieldState }) => (
              <Field data-invalid={fieldState.invalid}>
                <FieldLabel htmlFor={field.name}>Instagram</FieldLabel>
                <Input
                  {...field}
                  id={field.name}
                  placeholder="https://instagram.com/..."
                  aria-invalid={fieldState.invalid}
                />
                {fieldState.invalid ? (
                  <FieldError errors={[fieldState.error]} />
                ) : null}
              </Field>
            )}
          />

          <Controller
            name="websiteUrl"
            control={form.control}
            render={({ field, fieldState }) => (
              <Field data-invalid={fieldState.invalid}>
                <FieldLabel htmlFor={field.name}>Strona WWW</FieldLabel>
                <Input
                  {...field}
                  id={field.name}
                  placeholder="https://..."
                  aria-invalid={fieldState.invalid}
                />
                {fieldState.invalid ? (
                  <FieldError errors={[fieldState.error]} />
                ) : null}
              </Field>
            )}
          />

          <Controller
            name="photoUrl"
            control={form.control}
            render={({ field, fieldState }) => (
              <Field data-invalid={fieldState.invalid}>
                <FieldLabel htmlFor={field.name}>Zdjęcie (link)</FieldLabel>
                <Input
                  {...field}
                  id={field.name}
                  placeholder="https://..."
                  aria-invalid={fieldState.invalid}
                />
                <FieldDescription>
                  Link do zdjęcia profilowego, np. z Google Drive lub Discorda.
                </FieldDescription>
                {fieldState.invalid ? (
                  <FieldError errors={[fieldState.error]} />
                ) : null}
              </Field>
            )}
          />

          <Controller
            name="studentIndex"
            control={form.control}
            render={({ field, fieldState }) => (
              <Field data-invalid={fieldState.invalid}>
                <FieldLabel htmlFor={field.name}>Indeks</FieldLabel>
                <Input
                  {...field}
                  id={field.name}
                  aria-invalid={fieldState.invalid}
                  onBlur={(event) => {
                    field.onBlur();
                    suggestStudentEmail(event.target.value);
                  }}
                />
                <FieldDescription>
                  Tylko jeśli osoba jest studentem.
                </FieldDescription>
                {fieldState.invalid ? (
                  <FieldError errors={[fieldState.error]} />
                ) : null}
              </Field>
            )}
          />

          <Controller
            name="studyDepartment"
            control={form.control}
            render={({ field, fieldState }) => (
              <Field data-invalid={fieldState.invalid}>
                <FieldLabel htmlFor={field.name}>Wydział</FieldLabel>
                <Select
                  value={
                    field.value === undefined || field.value === ""
                      ? emptySelectValue
                      : field.value
                  }
                  onValueChange={(value) => {
                    field.onChange(value === emptySelectValue ? "" : value);
                    form.setValue("studyField", "");
                  }}
                >
                  <SelectTrigger
                    id={field.name}
                    aria-invalid={fieldState.invalid}
                  >
                    <SelectValue placeholder="Wybierz wydział" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={emptySelectValue}>Brak</SelectItem>
                    {universityInfoOptions.departments.map((department) => (
                      <SelectItem key={department.id} value={department.value}>
                        {department.label}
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

          <Field>
            <FieldLabel>Stopień studiów</FieldLabel>
            <Select
              value={studyDegree === "" ? emptySelectValue : studyDegree}
              onValueChange={(value) => {
                const nextValue = value === emptySelectValue ? "" : value;
                setStudyDegree(nextValue);
                form.setValue("studyField", "");
                form.setValue("studyYear", "");
              }}
            >
              <SelectTrigger>
                <SelectValue placeholder="Wybierz stopień" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={emptySelectValue}>Brak filtra</SelectItem>
                {studyDegreeOptions.map((degree) => (
                  <SelectItem key={degree.value} value={degree.value}>
                    {degree.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <FieldDescription>
              Filtr list poniżej. Wybierany automatycznie po wybraniu kierunku
              lub roku studiów.
            </FieldDescription>
          </Field>

          <Controller
            name="studyField"
            control={form.control}
            render={({ field, fieldState }) => (
              <Field data-invalid={fieldState.invalid}>
                <FieldLabel htmlFor={field.name}>Kierunek studiów</FieldLabel>
                <Combobox
                  options={fieldOptions.map((f) => ({
                    value: f.value,
                    label: f.label,
                  }))}
                  value={field.value ?? ""}
                  onValueChange={(value) => {
                    field.onChange(value);
                    if (value !== "") {
                      const selectedField = fieldOptions.find(
                        (f) => f.value === value,
                      );
                      if (selectedField !== undefined) {
                        if (
                          selectedDepartment === undefined ||
                          selectedDepartment === ""
                        ) {
                          form.setValue(
                            "studyDepartment",
                            selectedField.department,
                          );
                        }
                        if (
                          studyDegree === "" &&
                          (selectedField.studiesType === "1DEGREE" ||
                            selectedField.studiesType === "2DEGREE")
                        ) {
                          setStudyDegree(selectedField.studiesType);
                        }
                      }
                    }
                  }}
                  placeholder="Wybierz kierunek"
                />
                {fieldState.invalid ? (
                  <FieldError errors={[fieldState.error]} />
                ) : null}
              </Field>
            )}
          />

          <Controller
            name="studyYear"
            control={form.control}
            render={({ field, fieldState }) => (
              <Field data-invalid={fieldState.invalid}>
                <FieldLabel htmlFor={field.name}>Rok studiów</FieldLabel>
                <Select
                  value={
                    field.value === undefined || field.value === ""
                      ? emptySelectValue
                      : field.value
                  }
                  onValueChange={(value) => {
                    field.onChange(value === emptySelectValue ? "" : value);
                  }}
                >
                  <SelectTrigger
                    id={field.name}
                    aria-invalid={fieldState.invalid}
                  >
                    <SelectValue placeholder="Wybierz rok" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={emptySelectValue}>Brak</SelectItem>
                    {yearOptions.map((year) => (
                      <SelectItem key={year} value={year}>
                        {year}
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

          {fullAccess ? (
            <>
              <Controller
                name="bio"
                control={form.control}
                render={({ field, fieldState }) => (
                  <Field data-invalid={fieldState.invalid}>
                    <FieldLabel htmlFor={field.name}>
                      Bio / komentarz
                    </FieldLabel>
                    <Input
                      {...field}
                      id={field.name}
                      placeholder="np. wiceprezes ds. technologii"
                      aria-invalid={fieldState.invalid}
                    />
                    {fieldState.invalid ? (
                      <FieldError errors={[fieldState.error]} />
                    ) : null}
                  </Field>
                )}
              />

              <Controller
                name="hrNotes"
                control={form.control}
                render={({ field, fieldState }) => (
                  <Field data-invalid={fieldState.invalid}>
                    <FieldLabel htmlFor={field.name}>Notatki HR</FieldLabel>
                    <Textarea
                      {...field}
                      id={field.name}
                      placeholder="Doświadczenie zawodowe, hackathony, rozmowy, preferencje..."
                      aria-invalid={fieldState.invalid}
                    />
                    <FieldDescription>
                      Widoczne tylko dla zarządu.
                    </FieldDescription>
                    {fieldState.invalid ? (
                      <FieldError errors={[fieldState.error]} />
                    ) : null}
                  </Field>
                )}
              />

              <Field>
                <FieldLabel>Role</FieldLabel>
                <div className="flex flex-col gap-2">
                  {roleFields.fields.map((roleField, index) => {
                    const access = assignmentDecisions(assignmentAccess, {
                      ...roleField,
                      memberId,
                    });
                    return (
                      <div key={roleField.id} className="flex flex-col gap-1">
                        <div className="flex gap-2">
                          <Controller
                            name={`roleAssignments.${index}`}
                            control={form.control}
                            render={({ field }) => (
                              <RolePickerFields
                                access={access}
                                roleDefinitions={roleDefinitions}
                                allowedRoleIds={allowedRoleIds(
                                  assignmentAccess,
                                  memberId,
                                )}
                                boardTerms={boardTerms.filter(
                                  (term) =>
                                    assignmentAccess.availableTermIds.includes(
                                      term.id,
                                    ) || term.id === roleField.boardTermId,
                                )}
                                sections={sections}
                                value={field.value}
                                errors={
                                  form.formState.errors.roleAssignments?.[index]
                                }
                                onChange={field.onChange}
                              />
                            )}
                          />
                          <DisabledReason decision={access.remove}>
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              disabled={!access.remove.allowed}
                              onClick={() => {
                                roleFields.remove(index);
                              }}
                            >
                              <Trash2 />
                            </Button>
                          </DisabledReason>
                        </div>
                      </div>
                    );
                  })}
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      roleFields.append({
                        roleDefinitionId: "",
                        startedAt: "",
                      });
                    }}
                  >
                    <Plus /> Dodaj rolę
                  </Button>
                </div>
              </Field>

              <Field>
                <FieldLabel>
                  Adresy e-mail <RequiredMark />
                </FieldLabel>
                <div className="flex flex-col gap-2">
                  {emailFields.fields.map((emailField, index) => (
                    <div key={emailField.id} className="flex gap-2">
                      <Controller
                        name={`emails.${index}.email`}
                        control={form.control}
                        render={({ field, fieldState }) => (
                          <div className="flex-1">
                            <Input
                              {...field}
                              placeholder="adres@example.com"
                              aria-invalid={fieldState.invalid}
                            />
                            {fieldState.invalid ? (
                              <FieldError errors={[fieldState.error]} />
                            ) : null}
                          </div>
                        )}
                      />
                      <Controller
                        name={`emails.${index}.kind`}
                        control={form.control}
                        render={({ field }) => (
                          <Select
                            value={field.value}
                            onValueChange={field.onChange}
                          >
                            <SelectTrigger className="w-44">
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="login">logowanie</SelectItem>
                              <SelectItem value="notification">
                                powiadomienia
                              </SelectItem>
                            </SelectContent>
                          </Select>
                        )}
                      />
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        onClick={() => {
                          emailFields.remove(index);
                        }}
                      >
                        <Trash2 />
                      </Button>
                    </div>
                  ))}
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      emailFields.append({ email: "", kind: "notification" });
                    }}
                  >
                    <Plus /> Dodaj adres e-mail
                  </Button>
                  {emailsErrorMessage !== undefined && (
                    <FieldError errors={[{ message: emailsErrorMessage }]} />
                  )}
                </div>
              </Field>
            </>
          ) : null}

          <Controller
            name="showOnWebsite"
            control={form.control}
            render={({ field, fieldState }) => (
              <Field orientation="horizontal" data-invalid={fieldState.invalid}>
                <Checkbox
                  id={field.name}
                  checked={field.value === true}
                  onCheckedChange={(checked) => {
                    field.onChange(checked === true);
                  }}
                  aria-invalid={fieldState.invalid}
                />
                <FieldContent>
                  <FieldLabel htmlFor={field.name}>
                    Pokazuj mnie na stronie Solvro i w dokumentacji
                  </FieldLabel>
                  <FieldDescription>
                    Publiczne będą: imię i nazwisko, zdjęcie, opis, GitHub,
                    LinkedIn, Facebook, Instagram, strona WWW oraz role w kole.
                    Imię, nazwisko i role trafią też do publicznych plików
                    README na GitHubie.
                  </FieldDescription>
                  {fieldState.invalid ? (
                    <FieldError errors={[fieldState.error]} />
                  ) : null}
                </FieldContent>
              </Field>
            )}
          />

          <div className="flex gap-2">
            <Button type="submit" disabled={form.formState.isSubmitting}>
              {form.formState.isSubmitting ? (
                <Spinner />
              ) : submitSuccess ? (
                <Check />
              ) : (
                <Save />
              )}{" "}
              Zapisz
            </Button>
            <Button type="button" variant="outline" asChild>
              <Link
                href={
                  mode === "edit" && memberId !== undefined
                    ? `/members/${memberId}`
                    : "/members"
                }
                prefetch={false}
              >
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

function repeatedRoleKeys(
  roles: MemberFormInput["roleAssignments"],
): Set<string> {
  const keys = roles.map((role) => activeRoleKey(role));
  return new Set(
    keys.filter(
      (key): key is string =>
        key !== null && keys.indexOf(key) !== keys.lastIndexOf(key),
    ),
  );
}

function countWithoutSection(
  roles: MemberFormInput["roleAssignments"],
): Map<string, number> {
  const counts = new Map<string, number>();
  for (const role of roles) {
    if ((role.sectionId ?? "") === "") {
      counts.set(
        role.roleDefinitionId,
        (counts.get(role.roleDefinitionId) ?? 0) + 1,
      );
    }
  }
  return counts;
}
