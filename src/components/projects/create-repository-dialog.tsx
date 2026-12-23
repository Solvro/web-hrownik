"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { ArrowLeft, GitBranchPlus, Globe, Lock, Plus, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Controller, useFieldArray, useForm } from "react-hook-form";
import { toast } from "sonner";

import {
  assignRepoToTeams,
  createNewProjectRepository,
  listRepositoryTemplates,
  previewAssignRepoToTeams,
  previewNewRepository,
} from "@/actions/projects";
import { useAccessConfirmedSubmit } from "@/components/access/use-access-confirmed-submit";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Dialog,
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
import { refusalMessage } from "@/lib/operation-error";
import type { NewRepositoryPlan } from "@/lib/projects/new-repository";
import {
  teamRepositoryPermissionLabels,
  teamRepositoryPermissionOptions,
} from "@/lib/schemas/github";
import {
  REPOSITORY_NAME_TAKEN_MESSAGE,
  isRepositoryNameRefusal,
  newRepositorySchema,
  newRepositoryVisibilityLabels,
} from "@/lib/schemas/repositories";
import type {
  NewRepositoryValues,
  NewRepositoryVisibility,
} from "@/lib/schemas/repositories";
import { showActionError } from "@/lib/show-action-error";

export interface RepositoryTemplateOption {
  id: string;
  fullName: string;
  description: string | null;
  language: string | null;
}

const EMPTY_TEMPLATE = "none";

/** What the person is about to create, in the words of the form. */
export function PlanSummary({
  plan,
  projectVisibility,
}: {
  plan: NewRepositoryPlan;
  projectVisibility: "internal" | "public";
}) {
  return (
    <div className="space-y-3">
      <dl className="grid grid-cols-[8rem_1fr] gap-x-3 gap-y-2 text-sm">
        <dt className="text-muted-foreground">Repozytorium</dt>
        <dd className="font-medium wrap-anywhere">{plan.fullName}</dd>
        <dt className="text-muted-foreground">Zawartość</dt>
        <dd className="wrap-anywhere">
          {plan.template === null
            ? "Puste repozytorium z plikiem README"
            : `Kopia szablonu ${plan.template.fullName}`}
        </dd>
        <dt className="text-muted-foreground">Widoczność</dt>
        <dd>{newRepositoryVisibilityLabels[plan.visibility]}</dd>
        {plan.description === "" ? null : (
          <>
            <dt className="text-muted-foreground">Opis</dt>
            <dd className="wrap-anywhere">{plan.description}</dd>
          </>
        )}
        {plan.teams.length === 0 ? null : (
          <>
            <dt className="text-muted-foreground">Zespoły</dt>
            <dd>
              {plan.teams.map((entry) => (
                <div key={entry.teamId}>
                  {entry.teamName}:{" "}
                  {teamRepositoryPermissionLabels[
                    entry.permission as keyof typeof teamRepositoryPermissionLabels
                  ].toLowerCase()}
                </div>
              ))}
            </dd>
          </>
        )}
      </dl>
      {plan.visibility === "public" ? (
        <Alert variant="warning">
          <Globe />
          <AlertTitle>Repozytorium będzie publiczne</AlertTitle>
          <AlertDescription>
            Każdy w internecie zobaczy jego zawartość.
            {projectVisibility === "internal"
              ? " Projekt jest wewnętrzny, a jego repozytorium będzie widoczne publicznie."
              : ""}
          </AlertDescription>
        </Alert>
      ) : null}
      {plan.teams.length > 0 ? (
        <p className="text-muted-foreground text-sm">
          Uprawnienia zespołów na GitHubie potwierdzisz w następnym kroku, po
          utworzeniu repozytorium.
        </p>
      ) : null}
    </div>
  );
}

interface CommonProps {
  projectVisibility: "internal" | "public";
  initialValues?: NewRepositoryValues;
  defaultName: string;
  defaultVisibility: NewRepositoryVisibility;
  triggerLabel?: string;
}

type Props = CommonProps &
  (
    | {
        mode: "existing";
        projectId: string;
        teams: { id: string; name: string }[];
      }
    | {
        mode: "collect";
        /** The plan was confirmed; the project form keeps it until saving. */
        onConfirmed: (values: NewRepositoryValues, fingerprint: string) => void;
      }
  );

const formSchema = newRepositorySchema;

function DialogBody(props: Props & { onClose: () => void }) {
  const { onClose } = props;
  // Read from GitHub only now, so project pages don't wait for it.
  const [templateList, setTemplateList] = useState<{
    state: "loading" | "ready" | "failed";
    templates: RepositoryTemplateOption[];
  }>({ state: "loading", templates: [] });
  useEffect(() => {
    let cancelled = false;
    listRepositoryTemplates().then(
      (result) => {
        if (!cancelled) {
          setTemplateList({
            state: result.failed ? "failed" : "ready",
            templates: result.templates,
          });
        }
      },
      () => {
        if (!cancelled) {
          setTemplateList({ state: "failed", templates: [] });
        }
      },
    );
    return () => {
      cancelled = true;
    };
  }, []);
  const templates = templateList.templates;
  const templatesFailed = templateList.state === "failed";
  const templatesLoading = templateList.state === "loading";
  const router = useRouter();
  const confirmAccess = useAccessConfirmedSubmit();
  const [plan, setPlan] = useState<NewRepositoryPlan | null>(null);
  const [creating, setCreating] = useState(false);
  const form = useForm<NewRepositoryValues>({
    resolver: zodResolver(formSchema),
    defaultValues: props.initialValues ?? {
      name: props.defaultName,
      description: "",
      visibility: props.defaultVisibility,
      templateId: "",
      teams: [],
    },
  });
  const teamRows = useFieldArray({ control: form.control, name: "teams" });
  const projectTeams = props.mode === "existing" ? props.teams : [];
  const projectId = props.mode === "existing" ? props.projectId : null;

  async function onPreview(values: NewRepositoryValues) {
    try {
      setPlan(await previewNewRepository(projectId, values));
    } catch (error) {
      if (isRepositoryNameRefusal(refusalMessage(error))) {
        form.setError("name", {
          message: refusalMessage(error) ?? REPOSITORY_NAME_TAKEN_MESSAGE,
        });
        return;
      }
      showActionError(error);
    }
  }

  async function onCreate(confirmed: NewRepositoryPlan) {
    const values = form.getValues();
    if (props.mode === "collect") {
      props.onConfirmed(values, confirmed.fingerprint);
      onClose();
      return;
    }
    setCreating(true);
    try {
      const created = await createNewProjectRepository(
        props.projectId,
        values,
        confirmed.fingerprint,
      );
      toast.success(`Utworzono repozytorium ${created.fullName}`);
      onClose();
      router.refresh();
      if (values.teams.length > 0) {
        const done = await confirmAccess.run({
          preview: async () =>
            previewAssignRepoToTeams(created.projectRepositoryId, values.teams),
          commit: async (approved) =>
            assignRepoToTeams(
              created.projectRepositoryId,
              values.teams,
              approved,
            ),
        });
        if (done === null) {
          toast.info("Zespoły nie dostały uprawnień do repozytorium", {
            description: "Przypiszesz je przy repozytorium w projekcie.",
          });
        }
        router.refresh();
      }
    } catch (error) {
      if (isRepositoryNameRefusal(refusalMessage(error))) {
        setPlan(null);
        form.setError("name", {
          message: refusalMessage(error) ?? REPOSITORY_NAME_TAKEN_MESSAGE,
        });
      } else {
        showActionError(error);
        setPlan(null);
      }
      router.refresh();
    } finally {
      setCreating(false);
    }
  }

  if (plan !== null) {
    return (
      <>
        <DialogHeader>
          <DialogTitle>
            {props.mode === "collect"
              ? "Repozytorium do utworzenia"
              : "Utworzyć repozytorium na GitHubie?"}
          </DialogTitle>
          <DialogDescription>
            {props.mode === "collect"
              ? "Powstanie dopiero po zapisaniu projektu. "
              : "To zostanie utworzone. "}
            HRownik nigdy nie usuwa ani nie nadpisuje repozytoriów.
          </DialogDescription>
        </DialogHeader>
        <PlanSummary plan={plan} projectVisibility={props.projectVisibility} />
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            disabled={creating}
            onClick={() => {
              setPlan(null);
            }}
          >
            <ArrowLeft aria-hidden="true" data-icon="inline-start" />
            Wróć
          </Button>
          <Button
            type="button"
            disabled={creating}
            onClick={() => {
              void onCreate(plan);
            }}
          >
            <GitBranchPlus aria-hidden="true" data-icon="inline-start" />
            {creating
              ? "Tworzenie…"
              : props.mode === "collect"
                ? "Potwierdź"
                : "Utwórz repozytorium"}
          </Button>
        </DialogFooter>
      </>
    );
  }

  return (
    <form
      noValidate
      className="space-y-4"
      onSubmit={handleFormSubmit(form, onPreview)}
    >
      <DialogHeader>
        <DialogTitle>Nowe repozytorium</DialogTitle>
        <DialogDescription>
          Powstanie w organizacji na GitHubie i zostanie przypisane do projektu.
          Przed utworzeniem zobaczysz podsumowanie.
        </DialogDescription>
      </DialogHeader>
      <Controller
        name="templateId"
        control={form.control}
        render={({ field, fieldState }) => (
          <Field data-invalid={fieldState.invalid}>
            <FieldLabel htmlFor="new-repository-template">Szablon</FieldLabel>
            <Select
              disabled={templatesLoading}
              value={field.value === "" ? EMPTY_TEMPLATE : field.value}
              onValueChange={(value) => {
                field.onChange(value === EMPTY_TEMPLATE ? "" : value);
              }}
            >
              <SelectTrigger
                id="new-repository-template"
                aria-invalid={fieldState.invalid}
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={EMPTY_TEMPLATE}>
                  Puste repozytorium z plikiem README
                </SelectItem>
                {templates.map((template) => (
                  <SelectItem key={template.id} value={template.id}>
                    {template.fullName}
                    {template.language === null
                      ? ""
                      : ` (${template.language})`}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <FieldDescription>
              {templatesLoading
                ? "Wczytywanie szablonów z GitHuba…"
                : templatesFailed
                  ? "Nie udało się pobrać szablonów z GitHuba. Możesz utworzyć puste repozytorium."
                  : (templates.find((entry) => entry.id === field.value)
                      ?.description ??
                    "Szablony to repozytoria organizacji oznaczone jako szablon na GitHubie.")}
            </FieldDescription>
            {fieldState.invalid ? (
              <FieldError errors={[fieldState.error]} />
            ) : null}
          </Field>
        )}
      />
      <Controller
        name="name"
        control={form.control}
        render={({ field, fieldState }) => (
          <Field data-invalid={fieldState.invalid}>
            <FieldLabel htmlFor="new-repository-name">Nazwa</FieldLabel>
            <Input
              {...field}
              id="new-repository-name"
              autoComplete="off"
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
            <FieldLabel htmlFor="new-repository-description">
              Opis (opcjonalnie)
            </FieldLabel>
            <Input
              {...field}
              id="new-repository-description"
              autoComplete="off"
              aria-invalid={fieldState.invalid}
            />
            {fieldState.invalid ? (
              <FieldError errors={[fieldState.error]} />
            ) : null}
          </Field>
        )}
      />
      <Controller
        name="visibility"
        control={form.control}
        render={({ field, fieldState }) => (
          <Field data-invalid={fieldState.invalid}>
            <FieldLabel htmlFor="new-repository-visibility">
              Widoczność
            </FieldLabel>
            <Select value={field.value} onValueChange={field.onChange}>
              <SelectTrigger id="new-repository-visibility">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="private">
                  <Lock aria-hidden="true" />
                  Prywatne
                </SelectItem>
                <SelectItem value="public">
                  <Globe aria-hidden="true" />
                  Publiczne
                </SelectItem>
              </SelectContent>
            </Select>
            <FieldDescription>
              Domyślnie zgodna z widocznością projektu.
            </FieldDescription>
          </Field>
        )}
      />
      {props.mode === "existing" ? (
        <div className="space-y-2">
          <FieldLabel>Zespoły z dostępem (opcjonalnie)</FieldLabel>
          {projectTeams.length === 0 ? (
            <p className="text-muted-foreground text-sm">
              Projekt nie ma jeszcze zespołów. Uprawnienia zespołów możesz nadać
              później.
            </p>
          ) : null}
          {teamRows.fields.map((row, index) => (
            <div key={row.id} className="flex items-start gap-2">
              <Controller
                name={`teams.${index}.teamId` as const}
                control={form.control}
                render={({ field, fieldState }) => (
                  <Field data-invalid={fieldState.invalid} className="gap-1">
                    <FieldLabel className="sr-only">Zespół</FieldLabel>
                    <Select value={field.value} onValueChange={field.onChange}>
                      <SelectTrigger aria-invalid={fieldState.invalid}>
                        <SelectValue placeholder="Wybierz zespół" />
                      </SelectTrigger>
                      <SelectContent>
                        {projectTeams.map((entry) => (
                          <SelectItem key={entry.id} value={entry.id}>
                            {entry.name}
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
                name={`teams.${index}.permission` as const}
                control={form.control}
                render={({ field }) => (
                  <Field className="gap-1">
                    <FieldLabel className="sr-only">Uprawnienie</FieldLabel>
                    <Select value={field.value} onValueChange={field.onChange}>
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {teamRepositoryPermissionOptions.map((option) => (
                          <SelectItem key={option} value={option}>
                            {teamRepositoryPermissionLabels[option]}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </Field>
                )}
              />
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label="Usuń zespół"
                onClick={() => {
                  teamRows.remove(index);
                }}
              >
                <X aria-hidden="true" />
              </Button>
            </div>
          ))}
          {projectTeams.length > teamRows.fields.length ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                const used = new Set(
                  form.getValues("teams").map((entry) => entry.teamId),
                );
                teamRows.append({
                  teamId:
                    projectTeams.find((entry) => !used.has(entry.id))?.id ?? "",
                  permission: "push",
                });
              }}
            >
              <Plus aria-hidden="true" data-icon="inline-start" />
              Dodaj zespół
            </Button>
          ) : null}
        </div>
      ) : null}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          Anuluj
        </Button>
        <Button type="submit" disabled={form.formState.isSubmitting}>
          {form.formState.isSubmitting ? "Sprawdzanie…" : "Dalej"}
        </Button>
      </DialogFooter>
    </form>
  );
}

/** Opens the „Nowe repozytorium" dialog; creating anything needs the confirmation step in it. */
export function CreateRepositoryDialog(props: Props) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => {
          setOpen(true);
        }}
      >
        <GitBranchPlus aria-hidden="true" data-icon="inline-start" />
        {props.triggerLabel ?? "Utwórz nowe repozytorium"}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[90vh] overflow-y-auto">
          {open ? (
            <DialogBody
              {...props}
              onClose={() => {
                setOpen(false);
              }}
            />
          ) : null}
        </DialogContent>
      </Dialog>
    </>
  );
}
