import * as z from "zod";

import { OperationError } from "@/lib/operation-error";
import { toProjectStartDate } from "@/lib/project-dates";
import type { TeamMemberRow, TeamRow } from "@/lib/projects/mutations";
import {
  prepareAddTeamMember,
  prepareCreateTeam,
  prepareUpdateTeam,
  prepareUpdateTeamMember,
} from "@/lib/projects/team-operations";

import { defineCommand } from "./define";
import { assertAnyChange, idInput, nullToEmpty } from "./input";

interface ProjectRef {
  slug: string;
}

function teamOutcome(project: ProjectRef) {
  return ({ id, projectId, name }: TeamRow) => ({
    data: { id, projectId, name },
    revalidate: ["/projects", `/projects/${project.slug}`],
  });
}

function membershipOutcome(project: ProjectRef) {
  return (row: TeamMemberRow) => ({
    data: {
      id: row.id,
      teamId: row.teamId,
      memberId: row.memberId,
      roleDefinitionId: row.roleDefinitionId,
      joinedAt: toProjectStartDate(row.joinedAt),
      leftAt: toProjectStartDate(row.leftAt),
    },
    revalidate: [
      "/projects",
      `/projects/${project.slug}`,
      `/projects/${project.slug}/activity`,
      "/members",
      `/members/${row.memberId}`,
    ],
  });
}

/**
 * Any end date ends the membership at once, so a future one would not do what
 * it says. "Today" is the club's, whatever timezone the server runs in.
 */
function assertNotInFuture(date: string | null | undefined): void {
  const today = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Europe/Warsaw",
  }).format(new Date());
  if (date != null && date > today) {
    throw new OperationError(
      "invalid",
      "Data zakończenia nie może być w przyszłości, bo członkostwo kończy się od razu.",
    );
  }
}

export const createTeamCommand = defineCommand({
  name: "create_team",
  title: "Dodaj zespół",
  description: "Tworzy pusty zespół w projekcie.",
  entityType: "team",
  idField: null,
  input: z.strictObject({
    projectId: idInput("ID projektu (nie slug)."),
    name: z.string().trim().meta({ description: "Nazwa zespołu." }),
  }),
  prepare: async (actor, { projectId, ...values }) => {
    const { project, change } = await prepareCreateTeam(
      actor,
      projectId,
      values,
    );
    return { change, outcome: teamOutcome(project) };
  },
});

export const updateTeamCommand = defineCommand({
  name: "update_team",
  title: "Zmień zespół",
  description:
    "Zmienia nazwę zespołu. Skład zmienia się osobno, przez członkostwa w zespole.",
  entityType: "team",
  idField: "teamId",
  input: z.strictObject({
    teamId: idInput("ID zespołu."),
    name: z.string().trim().meta({ description: "Nowa nazwa zespołu." }),
  }),
  prepare: async (actor, { teamId, ...values }) => {
    const { project, change } = await prepareUpdateTeam(actor, teamId, values);
    return { change, outcome: teamOutcome(project) };
  },
});

export const addTeamMemberCommand = defineCommand({
  name: "add_team_member",
  title: "Dodaj osobę do zespołu",
  description:
    "Dodaje członka koła do zespołu projektowego z rolą o zakresie project_team. Ta sama osoba może mieć w zespole kilka różnych ról.",
  entityType: "team_membership",
  idField: null,
  input: z.strictObject({
    teamId: idInput("ID zespołu."),
    memberId: idInput("ID członka."),
    roleDefinitionId: idInput("ID roli o zakresie project_team."),
    joinedAt: z.iso.date().optional().meta({
      description: "Data dołączenia, RRRR-MM-DD. Domyślnie dzisiaj.",
    }),
  }),
  prepare: async (actor, { teamId, ...values }) => {
    const { project, change } = await prepareAddTeamMember(
      actor,
      teamId,
      values,
    );
    return { change, outcome: membershipOutcome(project) };
  },
});

export const updateTeamMemberCommand = defineCommand({
  name: "update_team_member",
  title: "Zmień członkostwo w zespole",
  description:
    "Zmienia rolę lub daty członkostwa w zespole. Aby usunąć osobę z zespołu, podaj leftAt: członkostwo się kończy, a historia zostaje.",
  entityType: "team_membership",
  idField: "teamMembershipId",
  input: z.strictObject({
    teamMembershipId: idInput("ID członkostwa w zespole (nie ID członka)."),
    roleDefinitionId: idInput(
      "ID nowej roli o zakresie project_team.",
    ).optional(),
    joinedAt: z.iso
      .date()
      .optional()
      .meta({ description: "Data dołączenia, RRRR-MM-DD." }),
    leftAt: z.iso.date().nullable().optional().meta({
      description:
        "Data odejścia, RRRR-MM-DD, najpóźniej dzisiaj. Wartość null wznawia członkostwo.",
    }),
  }),
  prepare: async (actor, { teamMembershipId, ...values }) => {
    assertAnyChange(values);
    assertNotInFuture(values.leftAt);
    const { project, change } = await prepareUpdateTeamMember(
      actor,
      teamMembershipId,
      nullToEmpty(values),
    );
    return { change, outcome: membershipOutcome(project) };
  },
});

export const teamCommands = [
  createTeamCommand,
  updateTeamCommand,
  addTeamMemberCommand,
  updateTeamMemberCommand,
];
