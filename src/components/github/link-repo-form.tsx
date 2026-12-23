"use client";
import { zodResolver } from "@hookform/resolvers/zod";
import { Link2 } from "lucide-react";
import { Controller, useForm } from "react-hook-form";

import {
  linkRepoToProject,
  linkRepoToProjectAndTeam,
  previewLinkRepoToProjectAndTeam,
} from "@/actions/github";
import { useAccessConfirmedSubmit } from "@/components/access/use-access-confirmed-submit";
import type {
  ProjectOption,
  TeamOption,
} from "@/components/github/unlinked-repos-list";
import { Button } from "@/components/ui/button";
import { Field, FieldError } from "@/components/ui/field";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { handleFormSubmit } from "@/lib/form-submit";
import type { LinkRepoFormValues } from "@/lib/schemas/github";
import { linkRepoFormSchema } from "@/lib/schemas/github";
import { showActionError } from "@/lib/show-action-error";
import { teamsForProject } from "@/lib/team-options";

export function LinkRepoForm({
  githubRepoId,
  projects,
  teams,
}: {
  githubRepoId: string;
  projects: ProjectOption[];
  teams: TeamOption[];
}) {
  const confirmAccess = useAccessConfirmedSubmit();
  const form = useForm<LinkRepoFormValues>({
    resolver: zodResolver(linkRepoFormSchema),
    defaultValues: { projectId: "", teamId: "none" },
  });

  async function onSubmit({ projectId, teamId }: LinkRepoFormValues) {
    try {
      if (teamId === "" || teamId === "none") {
        await linkRepoToProject(githubRepoId, projectId);
        return;
      }
      await confirmAccess.run({
        preview: async () =>
          previewLinkRepoToProjectAndTeam(githubRepoId, projectId, teamId),
        commit: async (approved) =>
          linkRepoToProjectAndTeam(githubRepoId, projectId, teamId, approved),
      });
    } catch (error) {
      showActionError(error);
    }
  }

  const pending = form.formState.isSubmitting;
  const selectedProjectId = form.watch("projectId");
  const projectTeams = teamsForProject(teams, selectedProjectId);

  return (
    <form
      onSubmit={handleFormSubmit(form, onSubmit)}
      noValidate
      className="flex flex-wrap items-start gap-2"
    >
      {confirmAccess.dialog}
      <Controller
        name="projectId"
        control={form.control}
        render={({ field, fieldState }) => (
          <Field data-invalid={fieldState.invalid} className="w-44 gap-1">
            <Select
              value={field.value}
              onValueChange={(value) => {
                field.onChange(value);
                form.setValue("teamId", "none");
              }}
            >
              <SelectTrigger
                className="h-8 w-44"
                aria-invalid={fieldState.invalid}
              >
                <SelectValue placeholder="Wybierz projekt" />
              </SelectTrigger>
              <SelectContent>
                {projects.map((project) => (
                  <SelectItem key={project.id} value={project.id}>
                    {project.name}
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
        name="teamId"
        control={form.control}
        render={({ field }) => (
          <Field className="w-44 gap-1">
            <Select
              value={field.value}
              onValueChange={field.onChange}
              disabled={selectedProjectId === ""}
            >
              <SelectTrigger
                className="h-8 w-44"
                title={
                  selectedProjectId === ""
                    ? "Najpierw wybierz projekt"
                    : undefined
                }
              >
                <SelectValue placeholder="Zespół (opcjonalnie)" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="none">Bez zespołu</SelectItem>
                {projectTeams.map((team) => (
                  <SelectItem key={team.id} value={team.id}>
                    {team.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
        )}
      />
      <Button type="submit" size="sm" className="h-8" disabled={pending}>
        <Link2 aria-hidden="true" data-icon="inline-start" />

        {pending ? "Przypisywanie…" : "Przypisz"}
      </Button>
    </form>
  );
}
