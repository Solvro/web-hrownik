"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { toast } from "sonner";
import * as z from "zod";

import {
  acceptTeamMappingProposal,
  createGithubTeam,
  createMissingProjectTeams,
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
import type {
  MappingProposal,
  ProjectTeamSetup,
} from "@/lib/access/github-teams-view";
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
          Utwórz zespół…
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Utwórz zespół GitHub</DialogTitle>
          <DialogDescription>
            Zespół powstanie w organizacji jako zamknięty. Możesz wskazać zespół
            nadrzędny.
          </DialogDescription>
        </DialogHeader>
        <form
          noValidate
          className="space-y-4"
          onSubmit={(event) => void form.handleSubmit(onSubmit)(event)}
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
      toast.success("Zespoły utworzone");
      setConfirming(null);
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
        Wszystkie zespoły projektów istnieją na GitHubie.
      </p>
    );
  }
  return (
    <>
      <ul className="divide-y rounded-md border text-sm">
        {setups.map((setup) => (
          <li
            key={setup.projectId}
            className="flex items-center justify-between gap-2 p-2"
          >
            <span>
              {setup.projectName}:{" "}
              <span className="text-muted-foreground">
                {setup.missing.map(({ name }) => name).join(", ")}
              </span>
            </span>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => {
                setConfirming(setup);
              }}
            >
              Utwórz brakujące
            </Button>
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
            <DialogTitle>Utworzyć zespoły na GitHubie?</DialogTitle>
            <DialogDescription>
              Powstaną zespoły:{" "}
              {confirming?.missing.map(({ name }) => name).join(", ")}.
              Uprawnienia do repozytoriów ustawisz osobno.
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
              Utwórz
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

/** Mappings proposed from legacy team slugs, to review one by one. */
export function MappingProposals({
  proposals,
}: {
  proposals: MappingProposal[];
}) {
  const router = useRouter();
  if (proposals.length === 0) {
    return <p className="text-muted-foreground text-sm">Brak propozycji.</p>;
  }

  async function accept(proposal: MappingProposal) {
    try {
      await acceptTeamMappingProposal(proposal);
      toast.success("Mapowanie dodane");
      router.refresh();
    } catch (error) {
      showActionError(error);
    }
  }

  return (
    <ul className="divide-y rounded-md border text-sm">
      {proposals.map((proposal) => (
        <li
          key={`${proposal.subjectType}-${proposal.subjectId}-${proposal.githubTeamId}`}
          className="flex items-center justify-between gap-2 p-2"
        >
          <span>
            {proposal.subjectLabel} →{" "}
            <strong>{proposal.githubTeamLabel}</strong>
          </span>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => void accept(proposal)}
          >
            Dodaj mapowanie
          </Button>
        </li>
      ))}
    </ul>
  );
}
