"use client";

import { toast } from "sonner";

import { createTeam } from "@/actions/projects";
import { TeamForm } from "@/components/projects/team-form";
import { useGithubTeamsConfirm } from "@/components/projects/use-github-teams-confirm";
import { toTeamSlug } from "@/lib/access/github-conventions";

export function NewTeamForm({
  projectId,
  projectSlug,
  canCreateGithubTeams = false,
}: {
  projectId: string;
  projectSlug: string;
  /** Offer creating the team's GitHub team when adding it. */
  canCreateGithubTeams?: boolean;
}) {
  const githubTeams = useGithubTeamsConfirm();
  return (
    <>
      {githubTeams.dialog}
      <TeamForm
        submitLabel="Dodaj zespół"
        resetOnSuccess
        onSubmit={async (values) => {
          let createGithubTeams = false;
          if (canCreateGithubTeams) {
            const answer = await githubTeams.ask({
              title: "Dodać zespół?",
              checkboxLabel: `Utwórz zespół ${toTeamSlug(projectSlug)}-${toTeamSlug(values.name)} na GitHubie`,
              submitLabel: "Dodaj zespół",
            });
            if (answer === null) {
              return false;
            }
            createGithubTeams = answer;
          }
          const { githubTeamsCreated } = await createTeam(projectId, values, {
            createGithubTeams,
          });
          if (githubTeamsCreated) {
            toast.success("Utworzono zespół na GitHubie");
          } else if (createGithubTeams) {
            toast.error("Nie udało się utworzyć zespołu na GitHubie", {
              description:
                "Zespół jest zapisany. Spróbuj ponownie przyciskiem „Utwórz” przy oznaczeniu GitHub tego zespołu.",
            });
          }
          return true;
        }}
      />
    </>
  );
}
