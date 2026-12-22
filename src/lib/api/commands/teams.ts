import * as z from "zod";

import { toFormDate, toOptionalFormDate } from "@/lib/form-dates";
import { OperationError } from "@/lib/operation-error";
import type { TeamMemberRow, TeamRow } from "@/lib/projects/mutations";
import {
  prepareAddTeamMember,
  prepareCreateTeam,
  prepareUpdateTeam,
  prepareUpdateTeamMember,
} from "@/lib/projects/team-operations";

import {
  assertEndNotInFuture,
  assertStartNotInFuture,
  dateInput,
  today,
} from "./dates";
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
      joinedAt: toFormDate(row.joinedAt),
      leftAt: toOptionalFormDate(row.leftAt),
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

const JOINED_IN_FUTURE =
  "Data dołączenia nie może być w przyszłości, bo członkostwo działa od razu po zapisaniu.";
const LEFT_IN_FUTURE =
  "Data odejścia nie może być w przyszłości, bo członkostwo kończy się od razu.";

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
    joinedAt: dateInput(
      "Data dołączenia, najpóźniej dzisiejsza. Domyślnie dzisiaj.",
    ),
    leftAt: dateInput(
      "Data odejścia, tylko przy dopisywaniu zakończonego członkostwa do historii. Wymaga daty dołączenia.",
    ),
  }),
  prepare: async (actor, { teamId, ...values }) => {
    assertStartNotInFuture(values.joinedAt, "joinedAt", JOINED_IN_FUTURE);
    assertEndNotInFuture(values.leftAt, "leftAt", LEFT_IN_FUTURE);
    if (values.leftAt !== undefined && values.joinedAt === undefined) {
      throw new OperationError(
        "invalid",
        "Podaj datę dołączenia zakończonego członkostwa.",
        "joinedAt",
      );
    }
    const { project, change } = await prepareAddTeamMember(actor, teamId, {
      joinedAt: today(),
      ...values,
    });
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
    joinedAt: dateInput("Data dołączenia, najpóźniej dzisiejsza."),
    leftAt: dateInput(
      "Data odejścia, najpóźniej dzisiejsza. Wartość null wznawia członkostwo.",
    ).nullable(),
  }),
  prepare: async (actor, { teamMembershipId, ...values }) => {
    assertAnyChange(values);
    assertStartNotInFuture(values.joinedAt, "joinedAt", JOINED_IN_FUTURE);
    assertEndNotInFuture(values.leftAt, "leftAt", LEFT_IN_FUTURE);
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
