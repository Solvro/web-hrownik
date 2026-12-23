"use client";
import { zodResolver } from "@hookform/resolvers/zod";
import { Link2, Plus } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { toast } from "sonner";
import * as z from "zod";

import {
  createGithubTeam,
  createMissingProjectTeams,
  mapConventionTeam,
} from "@/actions/github";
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
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { RESERVED_TEAM_NAME_MESSAGE } from "@/lib/access/github-conventions";
import type { ProjectTeamSetup } from "@/lib/access/github-teams-view";
import { handleFormSubmit } from "@/lib/form-submit";
import { showActionError } from "@/lib/show-action-error";

const NO_PARENT = "none";
const formSchema = z.object({
  name: z.string().trim().min(1, "Podaj nazwę zespołu").max(100),
  parentId: z.string().trim(),
});

/** „Utwórz zespół…" with an optional parent team. */
export function CreateTeamDialog({
  teams,
}: {
  teams: { id: string; name: string }[];
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const form = useForm<z.infer<typeof formSchema>>({
    resolver: zodResolver(formSchema),
    defaultValues: { name: "", parentId: NO_PARENT },
  });

  async function onSubmit(values: z.infer<typeof formSchema>) {
    try {
      await createGithubTeam({
        name: values.name,
        parentId: values.parentId === NO_PARENT ? null : values.parentId,
      });
      toast.success("Zespół utworzony na GitHubie");
      setOpen(false);
      form.reset();
      router.refresh();
    } catch (error) {
      showActionError(error);
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button type="button" variant="outline">
          <Plus aria-hidden="true" data-icon="inline-start" />
          Utwórz zespół…
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Utwórz zespół GitHub</DialogTitle>
          <DialogDescription>
            Zespół będzie widoczny dla wszystkich w organizacji. Możesz wybrać
            zespół nadrzędny.
          </DialogDescription>
        </DialogHeader>
        <form
          noValidate
          className="space-y-4"
          onSubmit={handleFormSubmit(form, onSubmit)}
        >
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
            name="parentId"
            control={form.control}
            render={({ field }) => (
              <Field>
                <FieldLabel htmlFor={field.name}>Zespół nadrzędny</FieldLabel>
                <Select value={field.value} onValueChange={field.onChange}>
                  <SelectTrigger id={field.name}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NO_PARENT}>Brak</SelectItem>
                    {teams.map((team) => (
                      <SelectItem key={team.id} value={team.id}>
                        {team.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
            )}
          />
          <DialogFooter>
            <Button type="submit" disabled={form.formState.isSubmitting}>
              <Plus aria-hidden="true" data-icon="inline-start" />
              Utwórz
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** „Utwórz brakujące zespoły projektu", after confirming the list. */
export function MissingProjectTeams({
  setups,
}: {
  setups: ProjectTeamSetup[];
}) {
  const router = useRouter();
  const [confirming, setConfirming] = useState<ProjectTeamSetup | null>(null);
  const [pending, setPending] = useState(false);

  async function create(setup: ProjectTeamSetup) {
    setPending(true);
    try {
      await createMissingProjectTeams(setup.projectId);
      toast.success(
        setup.missing.length === 0 ? "Liderzy przypisani" : "Zespoły utworzone",
      );
      setConfirming(null);
      router.refresh();
    } catch (error) {
      showActionError(error);
    } finally {
      setPending(false);
    }
  }

  async function assign(teamId: string) {
    setPending(true);
    try {
      await mapConventionTeam(teamId);
      toast.success("Zespół przypisany");
      router.refresh();
    } catch (error) {
      showActionError(error);
    } finally {
      setPending(false);
    }
  }

  if (setups.length === 0) {
    return (
      <p className="text-muted-foreground text-sm">
        Wszystkie zespoły projektów istnieją na GitHubie, a liderzy są
        przypisani.
      </p>
    );
  }
  return (
    <>
      <ul className="divide-y rounded-md border text-sm">
        {setups.map((setup) => (
          <li key={setup.projectId} className="space-y-2 p-2">
            <div className="flex items-center justify-between gap-2">
              <span className="min-w-0">
                {setup.projectName}
                {setup.missing.length === 0 && !setup.unmappedLeads ? null : (
                  <span className="text-muted-foreground">
                    :{" "}
                    {setup.missing.length === 0
                      ? "zespół liderów nie jest przypisany"
                      : setup.missing.map(({ name }) => name).join(", ")}
                  </span>
                )}
              </span>
              {setup.missing.length === 0 && !setup.unmappedLeads ? null : (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setConfirming(setup);
                  }}
                >
                  <Plus aria-hidden="true" data-icon="inline-start" />
                  {setup.missing.length === 0
                    ? "Przypisz liderów"
                    : "Utwórz brakujące"}
                </Button>
              )}
            </div>
            {setup.unmappedTeams.map(({ teamId, name }) => (
              <div
                key={teamId}
                className="flex items-center justify-between gap-2"
              >
                <span className="text-muted-foreground min-w-0">
                  {name} nie jest przypisany
                </span>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={pending}
                  onClick={() => void assign(teamId)}
                >
                  <Link2 aria-hidden="true" data-icon="inline-start" />
                  Przypisz zespół
                </Button>
              </div>
            ))}
            {setup.reservedName ? (
              <p className="text-muted-foreground text-xs">
                {RESERVED_TEAM_NAME_MESSAGE}
              </p>
            ) : null}
          </li>
        ))}
      </ul>
      <Dialog
        open={confirming !== null}
        onOpenChange={(open) => {
          if (!open) {
            setConfirming(null);
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {confirming?.missing.length === 0
                ? "Przypisać liderów?"
                : "Utworzyć zespoły na GitHubie?"}
            </DialogTitle>
            <DialogDescription>
              {confirming?.missing.length === 0
                ? null
                : `Powstaną zespoły: ${confirming?.missing.map(({ name }) => name).join(", ") ?? ""}. `}
              {confirming?.unmappedLeads === true
                ? "Zespół liderów zostanie przypisany do liderów projektu. "
                : null}
              Członków i uprawnienia do repozytoriów zatwierdzisz osobno w
              rozbieżnościach.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              type="button"
              disabled={pending}
              onClick={() => {
                if (confirming !== null) {
                  void create(confirming);
                }
              }}
            >
              <Plus aria-hidden="true" data-icon="inline-start" />
              {confirming?.missing.length === 0 ? "Przypisz" : "Utwórz"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
