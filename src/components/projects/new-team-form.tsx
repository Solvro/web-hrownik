"use client";

import { createTeam } from "@/actions/projects";
import { TeamForm } from "@/components/projects/team-form";

export function NewTeamForm({ projectId }: { projectId: string }) {
  return (
    <TeamForm
      submitLabel="Dodaj zespół"
      resetOnSuccess
      onSubmit={async (values) => createTeam(projectId, values)}
    />
  );
}
