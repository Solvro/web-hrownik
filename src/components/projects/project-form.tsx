"use client";
import { zodResolver } from "@hookform/resolvers/zod";
import {
  Check,
  FileWarning,
  Globe,
  Plus,
  Save,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Controller, useFieldArray, useForm } from "react-hook-form";
import { toast } from "sonner";

import {
  createProject,
  deleteProjectStatusEntry,
  previewDeleteProjectStatusEntry,
  previewUpdateProject,
  updateProject,
} from "@/actions/projects";
import { useAccessConfirmedSubmit } from "@/components/access/use-access-confirmed-submit";
import { MultiSelect } from "@/components/multi-select";
import { CreateRepositoryDialog } from "@/components/projects/create-repository-dialog";
import { useGithubTeamsConfirm } from "@/components/projects/use-github-teams-confirm";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Combobox } from "@/components/ui/combobox";
import { DisabledReason } from "@/components/ui/disabled-reason";
import {
  Field,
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
import { UnsavedChangesGuard } from "@/components/unsaved-changes-guard";
import { useSyncedDefaults } from "@/components/use-synced-defaults";
import { toTeamSlug } from "@/lib/access/github-conventions";
import { toClubFormDate } from "@/lib/form-dates";
import { handleFormSubmit } from "@/lib/form-submit";
import type { OrgProjectsResult } from "@/lib/integrations/github-projects";
import { refusalMessage } from "@/lib/operation-error";
import { declineNumeric } from "@/lib/polish";
import {
  PROJECT_SLUG_TAKEN_MESSAGE,
  SUBMITTED_REPORT_LOCKED_MESSAGE,
  orgProjectsMessages,
} from "@/lib/projects/messages";
import { isRedirectError } from "@/lib/redirect-error";
import type { RoleAssignmentAccess } from "@/lib/roles/access";
import { allowedRoleIds, assignmentDecisions } from "@/lib/roles/access";
import type { ProjectFormValues } from "@/lib/schemas/projects";
import { projectFormWithDatesSchema } from "@/lib/schemas/projects";
import {
  REPOSITORY_CHECK_FAILED_PREFIX,
  defaultRepositoryVisibility,
  newRepositoryVisibilityLabels,
} from "@/lib/schemas/repositories";
import type { NewRepositoryValues } from "@/lib/schemas/repositories";
import { showActionError } from "@/lib/show-action-error";

function slugify(value: string) {
  return value
    .toLowerCase()
    .trim()
    .replaceAll(/[^a-z0-9\s-]/g, "")
    .replaceAll(/[\s-]+/g, "-");
}

export function ProjectForm({
  assignmentAccess,
  mode = "create",
  projectId,
  repoOptions,
  githubProjects,
  linkedGithubProject,
  offerReportTask = false,
  reportLocked = false,
  statusHistory = [],
  memberOptions = [],
  projectRoleDefinitions = [],
  defaultValues,
  canCreateGithubTeams = false,
  canCreateRepository = false,
}: (
  | { mode?: "create"; assignmentAccess?: never }
  | { mode: "edit"; assignmentAccess: RoleAssignmentAccess }
) & {
  projectId?: string;
  repoOptions: { value: string; label: string }[];
  githubProjects: OrgProjectsResult;
  /** The board has the report, and this person isn't on it. */
  reportLocked?: boolean;
  /** Completing the project can also create the report task on GitHub. */
  offerReportTask?: boolean;
  /** Stays selectable when GitHub no longer lists it. */
  linkedGithubProject?: { value: string; label: string };
  statusHistory?: { id: string; status: string; createdAt: Date }[];
  memberOptions?: { id: string; fullName: string }[];
  projectRoleDefinitions?: { id: string; name: string }[];
  defaultValues?: ProjectFormValues;
  /** Offer creating the project's GitHub teams when adding it. */
  canCreateGithubTeams?: boolean;
  /** Offer creating a repository when adding the project (the board only). */
  canCreateRepository?: boolean;
}) {
  const router = useRouter();
  const githubTeams = useGithubTeamsConfirm();
  const confirmAccess = useAccessConfirmedSubmit();

  const form = useForm<ProjectFormValues>({
    resolver: zodResolver(projectFormWithDatesSchema),
    defaultValues: defaultValues ?? {
      name: "",
      slug: "",
      status: "active",
      startedAt: "",
      visibility: "internal",
      productionUrl: "",
      driveFolderUrl: "",
      projectCardDriveUrl: "",
      reportDriveUrl: "",
      leaderboardLimit: 5,
      leaderboardIncludeExternal: true,
      leaderboardIncludeBots: false,
      repositoryIds: [],
      githubProjectId: "",
      projectRoles: [],
    },
  });
  useSyncedDefaults(
    form,
    defaultValues,
    `${defaultValues?.loadedUpdatedAt ?? ""}|${defaultValues?.projectRolesVersion ?? ""}`,
  );
  // Keeps the form locked between a successful save and the route change, so a
  // second click cannot submit the same change again.
  const [navigating, setNavigating] = useState(false);
  const hasUnsavedChanges =
    form.formState.isDirty && !form.formState.isSubmitting;
  const projectRoles = useFieldArray({
    control: form.control,
    name: "projectRoles",
  });
  const projectName = form.watch("name");
  const slug = form.watch("slug");
  const suggestedSlug = slugify(projectName);
  const status = form.watch("status");
  const selectedRepoIds = form.watch("repositoryIds");
  const newRepository = form.watch("newRepository");
  const visibility = form.watch("visibility");
  // Confirmed in the dialog; the server compares it with what it would create.
  const [repositoryFingerprint, setRepositoryFingerprint] = useState<
    string | null
  >(null);
  // Why saving was refused because of the new repository; cleared by changing it.
  const [repositoryRefusal, setRepositoryRefusal] = useState<string | null>(
    null,
  );
  const suggestedRepoOptions = repoOptions.filter(
    (repo) =>
      !selectedRepoIds.includes(repo.value) &&
      repo.label.toLowerCase().includes(slug.toLowerCase()),
  );
  const initialRepoIds = defaultValues?.repositoryIds ?? [];
  const removedRepoFullNames =
    mode === "edit"
      ? initialRepoIds
          .filter((id) => !selectedRepoIds.includes(id))
          .map(
            (id) =>
              repoOptions.find((option) => option.value === id)?.label ??
              "Repozytorium",
          )
      : [];
  const suggestedRepoValues = suggestedRepoOptions.map((repo) => repo.value);

  const listedProjects =
    githubProjects.status === "ok"
      ? githubProjects.projects.map((entry) => ({
          value: entry.nodeId,
          label: entry.title,
        }))
      : [];
  const githubProjectOptions =
    linkedGithubProject === undefined ||
    listedProjects.some((entry) => entry.value === linkedGithubProject.value)
      ? listedProjects
      : [linkedGithubProject, ...listedProjects];

  function collectRepository(values: NewRepositoryValues, fingerprint: string) {
    setRepositoryFingerprint(fingerprint);
    setRepositoryRefusal(null);
    form.setValue("newRepository", values, { shouldDirty: true });
  }

  async function onSubmit(values: ProjectFormValues) {
    try {
      if (mode === "create") {
        let createGithubTeams = false;
        const parent = toTeamSlug(values.slug);
        if (canCreateGithubTeams && values.status !== "completed") {
          const answer = await githubTeams.ask({
            title: "Dodać projekt?",
            checkboxLabel: `Utwórz zespoły ${parent} i ${parent}-leads na GitHubie`,
            submitLabel: "Dodaj projekt",
          });
          if (answer === null) {
            return;
          }
          createGithubTeams = answer;
        }
        // Returns only when there is a GitHub result to report.
        const created = await createProject(values, {
          createGithubTeams,
          newRepositoryFingerprint: repositoryFingerprint ?? undefined,
        });
        if (created.githubNotices.length > 0) {
          toast.error("Projekt zapisany, ale sprawdź GitHuba", {
            description: created.githubNotices.join(" "),
          });
        } else if (createGithubTeams) {
          toast.success("Utworzono zespoły na GitHubie");
        }
        if (created.createdRepository !== null) {
          toast.success(`Utworzono repozytorium ${created.createdRepository}`);
        }
        setNavigating(true);
        form.reset(values);
        router.push(created.redirectTo);
      } else if (projectId !== undefined) {
        // Redirects on success unless platform results need a look first.
        // A new slug turns this page into a 404 as soon as the save lands, so
        // move on right away, behind the results.
        const isStillHere = confirmAccess.trackPage();
        const slugChanged = values.slug !== defaultValues?.slug;
        const result = await confirmAccess.run({
          preview: async () => previewUpdateProject(projectId, values),
          commit: async (approved) =>
            updateProject(projectId, values, approved),
          onResults: slugChanged
            ? (saved) => {
                router.replace(saved.redirectTo);
              }
            : undefined,
        });
        if (result !== null && isStillHere()) {
          setNavigating(true);
          form.reset(values);
          if (!slugChanged) {
            router.push(result.redirectTo);
          }
        }
      }
    } catch (error) {
      if (isRedirectError(error)) {
        setNavigating(true);
        form.reset(form.getValues());
        throw error;
      }
      // A taken slug belongs next to the field.
      if (refusalMessage(error) === PROJECT_SLUG_TAKEN_MESSAGE) {
        form.setError("slug", { message: PROJECT_SLUG_TAKEN_MESSAGE });
        return;
      }
      const refusal = refusalMessage(error);
      if (
        refusal?.startsWith(REPOSITORY_CHECK_FAILED_PREFIX) === true &&
        form.getValues("newRepository") !== undefined
      ) {
        setRepositoryRefusal(refusal);
        return;
      }
      showActionError(error);
      router.refresh();
    }
  }

  return (
    <form
      onSubmit={handleFormSubmit(form, onSubmit)}
      noValidate
      className="max-w-2xl"
    >
      <UnsavedChangesGuard when={hasUnsavedChanges} />
      {githubTeams.dialog}
      <FieldSet disabled={form.formState.isSubmitting || navigating}>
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
            name="slug"
            control={form.control}
            render={({ field, fieldState }) => (
              <Field data-invalid={fieldState.invalid}>
                <FieldLabel htmlFor={field.name}>Slug</FieldLabel>
                <div className="flex gap-2">
                  <Input
                    {...field}
                    id={field.name}
                    placeholder="nazwa-projektu"
                    aria-invalid={fieldState.invalid}
                  />
                  {mode === "create" ? (
                    <Button
                      type="button"
                      variant="outline"
                      disabled={suggestedSlug === "" || suggestedSlug === slug}
                      onClick={() => {
                        form.setValue("slug", suggestedSlug, {
                          shouldDirty: true,
                          shouldValidate: true,
                        });
                      }}
                      className="max-w-48 shrink-0 truncate"
                      title={suggestedSlug}
                    >
                      <Sparkles aria-hidden="true" data-icon="inline-start" />
                      <span className="truncate">
                        {suggestedSlug === "" ? "Sugestia" : suggestedSlug}
                      </span>
                    </Button>
                  ) : null}
                </div>
                {fieldState.invalid ? (
                  <FieldError errors={[fieldState.error]} />
                ) : null}
              </Field>
            )}
          />
          <div className="grid grid-cols-2 gap-4">
            <Controller
              name="status"
              control={form.control}
              render={({ field }) => (
                <Field>
                  <FieldLabel>Status</FieldLabel>
                  <Select value={field.value} onValueChange={field.onChange}>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="active">aktywny</SelectItem>
                      <SelectItem value="completed">zakończony</SelectItem>
                      <SelectItem value="suspended">zawieszony</SelectItem>
                    </SelectContent>
                  </Select>
                </Field>
              )}
            />
            <Controller
              name="visibility"
              control={form.control}
              render={({ field }) => (
                <Field>
                  <FieldLabel>Publiczność</FieldLabel>
                  <Select value={field.value} onValueChange={field.onChange}>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="internal">wewnętrzny</SelectItem>
                      <SelectItem value="public">publiczny</SelectItem>
                    </SelectContent>
                  </Select>
                </Field>
              )}
            />
          </div>
          <Controller
            name="startedAt"
            control={form.control}
            render={({ field, fieldState }) => (
              <Field data-invalid={fieldState.invalid}>
                <FieldLabel htmlFor={field.name}>Data rozpoczęcia</FieldLabel>
                <Input
                  {...field}
                  id={field.name}
                  type="date"
                  aria-label="Data rozpoczęcia projektu"
                  aria-invalid={fieldState.invalid}
                />
                {fieldState.invalid ? (
                  <FieldError errors={[fieldState.error]} />
                ) : null}
              </Field>
            )}
          />
          {mode === "create" && status === "completed" ? (
            <Controller
              name="endedAt"
              control={form.control}
              render={({ field, fieldState }) => (
                <Field data-invalid={fieldState.invalid}>
                  <FieldLabel htmlFor={field.name}>Data zakończenia</FieldLabel>
                  <Input
                    {...field}
                    value={field.value ?? ""}
                    id={field.name}
                    type="date"
                    aria-label="Data zakończenia projektu"
                    aria-invalid={fieldState.invalid}
                  />
                  {fieldState.invalid ? (
                    <FieldError errors={[fieldState.error]} />
                  ) : null}
                </Field>
              )}
            />
          ) : null}
          <Controller
            name="productionUrl"
            control={form.control}
            render={({ field, fieldState }) => (
              <Field data-invalid={fieldState.invalid}>
                <FieldLabel htmlFor={field.name}>Link produkcyjny</FieldLabel>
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
            name="driveFolderUrl"
            control={form.control}
            render={({ field, fieldState }) => (
              <Field data-invalid={fieldState.invalid}>
                <FieldLabel htmlFor={field.name}>
                  Folder Google Drive
                </FieldLabel>
                <Input
                  {...field}
                  id={field.name}
                  placeholder="https://drive.google.com/..."
                  aria-invalid={fieldState.invalid}
                />
                {fieldState.invalid ? (
                  <FieldError errors={[fieldState.error]} />
                ) : null}
              </Field>
            )}
          />
          <Controller
            name="projectCardDriveUrl"
            control={form.control}
            render={({ field, fieldState }) => (
              <Field data-invalid={fieldState.invalid}>
                <FieldLabel htmlFor={field.name}>Karta projektu</FieldLabel>
                <Input
                  {...field}
                  id={field.name}
                  placeholder="https://docs.google.com/..."
                  aria-invalid={fieldState.invalid}
                />
                {fieldState.invalid ? (
                  <FieldError errors={[fieldState.error]} />
                ) : null}
                {mode === "edit" && field.value === "" ? (
                  <Alert variant="warning">
                    <FileWarning />
                    <AlertTitle>Wymagane</AlertTitle>
                    <AlertDescription>
                      Karta projektu jest wymagana dla każdego projektu.
                    </AlertDescription>
                  </Alert>
                ) : null}
              </Field>
            )}
          />
          {offerReportTask &&
          status === "completed" &&
          defaultValues?.status !== "completed" ? (
            <Controller
              name="createReportTask"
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
                  <FieldLabel htmlFor={field.name} className="font-normal">
                    Utwórz na GitHubie zadanie „Wypełnij sprawozdanie” dla
                    liderów projektu
                  </FieldLabel>
                </Field>
              )}
            />
          ) : null}
          {status === "completed" ? (
            <Controller
              name="reportDriveUrl"
              control={form.control}
              render={({ field, fieldState }) => (
                <Field data-invalid={fieldState.invalid}>
                  <FieldLabel htmlFor={field.name}>Sprawozdanie</FieldLabel>
                  <Input
                    {...field}
                    id={field.name}
                    placeholder="https://docs.google.com/..."
                    aria-invalid={fieldState.invalid}
                    readOnly={reportLocked}
                  />
                  {reportLocked ? (
                    <FieldDescription>
                      {SUBMITTED_REPORT_LOCKED_MESSAGE}
                    </FieldDescription>
                  ) : null}
                  {fieldState.invalid ? (
                    <FieldError errors={[fieldState.error]} />
                  ) : null}
                  {mode === "edit" && field.value === "" ? (
                    <Alert variant="warning">
                      <FileWarning />
                      <AlertTitle>Wymagane</AlertTitle>
                      <AlertDescription>
                        Sprawozdanie jest wymagane dla zakończonego projektu.
                      </AlertDescription>
                    </Alert>
                  ) : null}
                </Field>
              )}
            />
          ) : null}
          <Controller
            name="repositoryIds"
            control={form.control}
            render={({ field }) => (
              <Field>
                <FieldLabel>Repozytoria GitHub</FieldLabel>
                {repoOptions.length === 0 ? (
                  <FieldDescription>
                    Integracja z GitHub nie jest skonfigurowana albo organizacja
                    nie ma repozytoriów — repozytoria można podłączyć później.
                  </FieldDescription>
                ) : (
                  <div className="space-y-2">
                    {slug.trim() !== "" && suggestedRepoOptions.length > 0 ? (
                      <div className="bg-muted/40 rounded-md border p-2 text-sm">
                        <div className="flex items-center justify-between gap-2">
                          <span>
                            Sugerowane dla slugu:{" "}
                            {declineNumeric(
                              suggestedRepoOptions.length,
                              "repozytorium",
                            )}
                          </span>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => {
                              field.onChange([
                                ...new Set([
                                  ...field.value,
                                  ...suggestedRepoValues,
                                ]),
                              ]);
                            }}
                          >
                            <Check
                              aria-hidden="true"
                              data-icon="inline-start"
                            />
                            Wybierz wszystkie
                          </Button>
                        </div>
                        <p className="text-muted-foreground mt-1 truncate">
                          {suggestedRepoOptions
                            .map((repo) => repo.label)
                            .join(", ")}
                        </p>
                      </div>
                    ) : null}
                    <MultiSelect
                      options={repoOptions}
                      value={field.value}
                      onChange={field.onChange}
                      placeholder="Wybierz repozytoria"
                    />
                    {removedRepoFullNames.length > 0 ? (
                      <Alert variant="warning">
                        <FileWarning />
                        <AlertTitle>
                          Odłączysz{" "}
                          {declineNumeric(
                            removedRepoFullNames.length,
                            "repozytorium",
                          )}
                        </AlertTitle>
                        <AlertDescription>
                          Po zapisaniu z projektu zniknie zebrana aktywność z{" "}
                          {removedRepoFullNames.join(", ")} oraz przypisania
                          tych repozytoriów do zespołów. Samo repozytorium na
                          GitHubie pozostanie bez zmian.
                        </AlertDescription>
                      </Alert>
                    ) : null}
                  </div>
                )}
              </Field>
            )}
          />
          {mode === "create" && canCreateRepository ? (
            <Field>
              <FieldLabel>Nowe repozytorium</FieldLabel>
              {newRepository === undefined ? (
                <div>
                  <CreateRepositoryDialog
                    mode="collect"
                    projectVisibility={visibility}
                    defaultName={slug}
                    defaultVisibility={defaultRepositoryVisibility(visibility)}
                    onConfirmed={collectRepository}
                  />
                </div>
              ) : (
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center gap-2 rounded-md border p-2 text-sm">
                    <span className="min-w-0 flex-1 wrap-anywhere">
                      Powstanie repozytorium {newRepository.name} (
                      {newRepositoryVisibilityLabels[
                        newRepository.visibility
                      ].toLowerCase()}
                      {newRepository.templateId === ""
                        ? ", puste z README"
                        : ", z szablonu"}
                      ).
                    </span>
                    <CreateRepositoryDialog
                      mode="collect"
                      triggerLabel="Popraw"
                      projectVisibility={visibility}
                      initialValues={newRepository}
                      defaultName={slug}
                      defaultVisibility={defaultRepositoryVisibility(
                        visibility,
                      )}
                      onConfirmed={collectRepository}
                    />
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        setRepositoryFingerprint(null);
                        setRepositoryRefusal(null);
                        form.setValue("newRepository", undefined, {
                          shouldDirty: true,
                        });
                      }}
                    >
                      <X aria-hidden="true" data-icon="inline-start" />
                      Usuń
                    </Button>
                  </div>
                  {visibility === "internal" &&
                  newRepository.visibility === "public" ? (
                    <Alert variant="warning">
                      <Globe />
                      <AlertTitle>
                        Publiczne repozytorium wewnętrznego projektu
                      </AlertTitle>
                      <AlertDescription>
                        Każdy w internecie zobaczy zawartość repozytorium, choć
                        projekt jest wewnętrzny.
                      </AlertDescription>
                    </Alert>
                  ) : null}
                  {repositoryRefusal === null ? null : (
                    <Alert variant="destructive">
                      <FileWarning />
                      <AlertTitle>Projekt nie został zapisany</AlertTitle>
                      <AlertDescription>
                        {repositoryRefusal.replace(
                          REPOSITORY_CHECK_FAILED_PREFIX,
                          "",
                        )}{" "}
                        Popraw repozytorium albo je usuń, a potem zapisz projekt
                        jeszcze raz. Wpisane dane projektu zostały.
                      </AlertDescription>
                    </Alert>
                  )}
                </div>
              )}
              <FieldDescription>
                Repozytorium powstanie po zapisaniu projektu, ale przed zapisem
                sprawdzamy jeszcze raz nazwę i szablon. Jeśli kontrola się nie
                powiedzie, projekt się nie zapisze, dopóki nie poprawisz
                repozytorium albo go nie usuniesz. Jeśli GitHub odmówi dopiero
                po zapisie, projekt zostanie, a repozytorium utworzysz na jego
                stronie.
              </FieldDescription>
            </Field>
          ) : null}
          <Controller
            name="githubProjectId"
            control={form.control}
            render={({ field, fieldState }) => (
              <Field data-invalid={fieldState.invalid}>
                <FieldLabel htmlFor={field.name}>
                  Tablica w GitHub Projects
                </FieldLabel>
                {githubProjectOptions.length > 0 ? (
                  <Combobox
                    id={field.name}
                    options={githubProjectOptions}
                    value={field.value ?? ""}
                    onValueChange={field.onChange}
                    placeholder="Wybierz tablicę"
                    aria-invalid={fieldState.invalid}
                  />
                ) : null}
                <FieldDescription>
                  {githubProjects.status === "ok"
                    ? githubProjectOptions.length === 0
                      ? "Organizacja nie ma otwartych tablic na GitHubie."
                      : "Nowe zadania z HRownika trafią na tę tablicę. Wybierz ją ponownie, aby odłączyć."
                    : orgProjectsMessages[githubProjects.status]}
                </FieldDescription>
                {fieldState.invalid ? (
                  <FieldError errors={[fieldState.error]} />
                ) : null}
              </Field>
            )}
          />
          {mode === "edit" && statusHistory.length > 0 ? (
            <Field>
              <FieldLabel>Historia statusów</FieldLabel>
              <FieldDescription>
                Kolejne zmiany statusu projektu. Dodaj nowy wpis, aby zmienić
                aktualny status. Wpis usuniesz, gdy formularz nie ma
                niezapisanych zmian.
              </FieldDescription>
              <div className="space-y-2">
                {statusHistory.map((entry) => (
                  <div
                    key={entry.id}
                    className="flex items-center gap-2 rounded-md border p-2 text-sm"
                  >
                    <span className="inline-flex items-center gap-1.5">
                      <span
                        className={`inline-block size-2 rounded-full ${
                          entry.status === "active"
                            ? "bg-green-500"
                            : entry.status === "completed"
                              ? "bg-blue-500"
                              : "bg-red-500"
                        }`}
                      />
                      {entry.status === "active"
                        ? "aktywny"
                        : entry.status === "completed"
                          ? "zakończony"
                          : "zawieszony"}
                    </span>
                    <span className="text-muted-foreground">
                      {new Date(entry.createdAt).toLocaleDateString("pl-PL")}
                    </span>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="ml-auto size-6"
                      // Deleting refreshes the project, which would make
                      // unsaved edits outdated.
                      disabled={statusHistory.length <= 1 || hasUnsavedChanges}
                      onClick={() => {
                        confirmAccess
                          .run({
                            preview: async () =>
                              previewDeleteProjectStatusEntry(entry.id),
                            commit: async (approved) =>
                              deleteProjectStatusEntry(entry.id, approved),
                          })
                          .catch(showActionError);
                      }}
                    >
                      <Trash2 className="size-3.5" />
                    </Button>
                  </div>
                ))}
              </div>
            </Field>
          ) : null}
          <div className="grid gap-4 sm:grid-cols-3">
            <Controller
              name="leaderboardLimit"
              control={form.control}
              render={({ field, fieldState }) => (
                <Field data-invalid={fieldState.invalid}>
                  <FieldLabel htmlFor={field.name}>
                    Top kontrybutorów
                  </FieldLabel>
                  <Input
                    {...field}
                    id={field.name}
                    type="number"
                    min={1}
                    max={50}
                    aria-invalid={fieldState.invalid}
                  />
                  {fieldState.invalid ? (
                    <FieldError errors={[fieldState.error]} />
                  ) : null}
                </Field>
              )}
            />
            <Controller
              name="leaderboardIncludeExternal"
              control={form.control}
              render={({ field }) => (
                <label
                  htmlFor={field.name}
                  className="flex items-center gap-2 text-sm sm:mt-7"
                >
                  <Checkbox
                    id={field.name}
                    checked={field.value}
                    onCheckedChange={(checked) => {
                      field.onChange(checked === true);
                    }}
                  />
                  Zewnętrzni
                </label>
              )}
            />
            <Controller
              name="leaderboardIncludeBots"
              control={form.control}
              render={({ field }) => (
                <label
                  htmlFor={field.name}
                  className="flex items-center gap-2 text-sm sm:mt-7"
                >
                  <Checkbox
                    id={field.name}
                    checked={field.value}
                    onCheckedChange={(checked) => {
                      field.onChange(checked === true);
                    }}
                  />
                  Boty
                </label>
              )}
            />
          </div>
          {mode === "edit" && assignmentAccess !== undefined ? (
            <Field>
              <FieldLabel>Role w całym projekcie</FieldLabel>
              <FieldDescription>
                Role z zakresem projektu, np. Product Owner, przypisują osobę do
                całego projektu poza zespołami.
              </FieldDescription>
              <div className="space-y-2">
                {projectRoles.fields.map((role, index) => {
                  const access = assignmentDecisions(assignmentAccess, role);
                  return (
                    <div
                      key={role.id}
                      className="flex flex-wrap gap-2 rounded-md border p-2"
                    >
                      <Controller
                        name={`projectRoles.${index}.memberId`}
                        control={form.control}
                        render={({ field, fieldState }) => (
                          <Field
                            data-invalid={fieldState.invalid}
                            className="min-w-48 flex-1 gap-1"
                          >
                            <FieldLabel
                              className="sr-only"
                              htmlFor={field.name}
                            >
                              Osoba
                            </FieldLabel>
                            <Select
                              disabled={!access.target.allowed}
                              value={field.value}
                              onValueChange={(value) => {
                                field.onChange(value);
                                form.setValue(
                                  `projectRoles.${index}.roleDefinitionId`,
                                  "",
                                );
                              }}
                            >
                              <SelectTrigger
                                id={field.name}
                                ref={field.ref}
                                onBlur={field.onBlur}
                                aria-invalid={fieldState.invalid}
                                aria-label="Osoba"
                                className="w-full"
                              >
                                <SelectValue placeholder="Osoba" />
                              </SelectTrigger>
                              <SelectContent>
                                {memberOptions.map((member) => (
                                  <SelectItem key={member.id} value={member.id}>
                                    {member.fullName}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                            <FieldError errors={[fieldState.error]} />
                          </Field>
                        )}
                      />
                      <Controller
                        name={`projectRoles.${index}.roleDefinitionId`}
                        control={form.control}
                        render={({ field, fieldState }) => (
                          <Field
                            data-invalid={fieldState.invalid}
                            className="min-w-44 flex-1 gap-1"
                          >
                            <FieldLabel
                              className="sr-only"
                              htmlFor={field.name}
                            >
                              Rola
                            </FieldLabel>
                            <Select
                              disabled={!access.change.allowed}
                              value={field.value}
                              onValueChange={field.onChange}
                            >
                              <SelectTrigger
                                id={field.name}
                                ref={field.ref}
                                onBlur={field.onBlur}
                                aria-invalid={fieldState.invalid}
                                aria-label="Rola"
                                className="w-full"
                              >
                                <SelectValue placeholder="Rola" />
                              </SelectTrigger>
                              <SelectContent>
                                {projectRoleDefinitions
                                  .filter(
                                    (option) =>
                                      option.id === role.roleDefinitionId ||
                                      allowedRoleIds(
                                        assignmentAccess,
                                        form.watch(
                                          `projectRoles.${index}.memberId`,
                                        ),
                                      ).includes(option.id),
                                  )
                                  .map((roleDefinition) => (
                                    <SelectItem
                                      key={roleDefinition.id}
                                      value={roleDefinition.id}
                                    >
                                      {roleDefinition.name}
                                    </SelectItem>
                                  ))}
                              </SelectContent>
                            </Select>
                            <FieldError errors={[fieldState.error]} />
                          </Field>
                        )}
                      />
                      <Controller
                        name={`projectRoles.${index}.startedAt`}
                        control={form.control}
                        render={({ field, fieldState }) => (
                          <Field
                            data-invalid={fieldState.invalid}
                            className="w-40 gap-1"
                          >
                            <FieldLabel
                              className="sr-only"
                              htmlFor={field.name}
                            >
                              Data objęcia roli
                            </FieldLabel>
                            <Input
                              disabled={!access.startDate.allowed}
                              id={field.name}
                              {...field}
                              type="date"
                              aria-invalid={fieldState.invalid}
                              aria-label="Data objęcia roli"
                              className="w-40"
                            />
                            <FieldError errors={[fieldState.error]} />
                          </Field>
                        )}
                      />
                      <Controller
                        name={`projectRoles.${index}.endedAt`}
                        control={form.control}
                        render={({ field, fieldState }) => (
                          <Field
                            data-invalid={fieldState.invalid}
                            className="w-40 gap-1"
                          >
                            <FieldLabel
                              className="sr-only"
                              htmlFor={field.name}
                            >
                              Data zakończenia roli
                            </FieldLabel>
                            <Input
                              disabled={!access.end.allowed}
                              id={field.name}
                              {...field}
                              onChange={(event) => {
                                const decision = access.reactivate;
                                if (
                                  event.target.value === "" &&
                                  !decision.allowed
                                ) {
                                  showActionError(new Error(decision.reason));
                                  return;
                                }
                                field.onChange(event);
                              }}
                              type="date"
                              aria-invalid={fieldState.invalid}
                              aria-label="Data zakończenia roli"
                              className="w-40"
                            />
                            <FieldError errors={[fieldState.error]} />
                          </Field>
                        )}
                      />
                      <DisabledReason decision={access.remove}>
                        <Button
                          type="button"
                          variant="outline"
                          size="icon"
                          disabled={!access.remove.allowed}
                          aria-label="Usuń rolę"
                          onClick={() => {
                            projectRoles.remove(index);
                          }}
                        >
                          <Trash2 />
                        </Button>
                      </DisabledReason>
                    </div>
                  );
                })}
                <Button
                  type="button"
                  variant="outline"
                  disabled={
                    memberOptions.length === 0 ||
                    projectRoleDefinitions.length === 0
                  }
                  onClick={() => {
                    projectRoles.append({
                      memberId: "",
                      roleDefinitionId: "",
                      startedAt: toClubFormDate(new Date()),
                      endedAt: "",
                    });
                  }}
                >
                  <Plus />
                  Dodaj rolę projektową
                </Button>
              </div>
            </Field>
          ) : null}
          <div className="flex gap-2">
            <Button type="submit" disabled={form.formState.isSubmitting}>
              {mode === "create" ? <Plus /> : <Save />}
              {mode === "create" ? "Dodaj projekt" : "Zapisz"}
            </Button>
            <Button type="button" variant="outline" asChild>
              <Link
                href={
                  mode === "edit" && defaultValues?.slug !== undefined
                    ? `/projects/${defaultValues.slug}`
                    : "/projects"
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
