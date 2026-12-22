import { eq } from "drizzle-orm";
import * as z from "zod";

import { db } from "@/db";
import { roleAssignment } from "@/db/schema/roles";
import { toFormDate } from "@/lib/form-dates";
import { OperationError } from "@/lib/operation-error";
import {
  prepareAssignRole,
  prepareUpdateRoleAssignment,
} from "@/lib/roles/operations";

import {
  assertEndNotInFuture,
  assertRoleStart,
  dateInput,
  defaultRoleStart,
} from "./dates";
import type { WriteCommand } from "./define";
import { defineCommand } from "./define";
import { assertAnyChange, idInput, nullToEmpty } from "./input";

export const roleTargetShape = {
  boardTermId: idInput("ID kadencji, tylko dla roli w zarządzie.").optional(),
  sectionId: idInput("ID sekcji, tylko dla roli w sekcji.").optional(),
  projectId: idInput(
    "ID projektu (nie slug), tylko dla roli w projekcie.",
  ).optional(),
};

/** A second target would be ignored, so it must be a mistake. */
export function assertSingleTarget(
  target: {
    boardTermId?: string;
    sectionId?: string;
    projectId?: string;
  },
  /** Where the target fields sit in the input. */
  prefix?: string,
): void {
  const given = [target.boardTermId, target.sectionId, target.projectId].filter(
    (id) => id !== undefined,
  );
  if (given.length > 1) {
    throw new OperationError(
      "invalid",
      "Podaj tylko jedno z pól: boardTermId, sectionId, projectId.",
      prefix === undefined ? "boardTermId" : `${prefix}.boardTermId`,
    );
  }
}

function assignmentOutcome(row: typeof roleAssignment.$inferSelect) {
  return {
    data: {
      id: row.id,
      memberId: row.memberId,
      roleDefinitionId: row.roleDefinitionId,
      boardTermId: row.boardTermId,
      sectionId: row.sectionId,
      projectId: row.projectId,
      startedAt: toFormDate(row.startedAt),
      endedAt: row.endedAt === null ? null : toFormDate(row.endedAt),
    },
    revalidate: [
      "/members",
      `/members/${row.memberId}`,
      ...(row.boardTermId === null ? [] : ["/boards"]),
      ...(row.sectionId === null ? [] : [`/sections/${row.sectionId}`]),
      ...(row.projectId === null ? [] : ["/projects"]),
    ],
  };
}

export const assignRoleCommand = defineCommand({
  name: "assign_role",
  title: "Nadaj rolę",
  description:
    "Nadaje osobie rolę w zarządzie, sekcji albo całym projekcie. Przynależność do sekcji to rola „członek” w tej sekcji. Podaj ID kadencji, sekcji albo projektu, zgodnie z zakresem roli. Role w zespołach projektowych nadaje się przez skład zespołu. Ról w zarządzie i sekcjach nie zmienisz osobie z wyższymi uprawnieniami niż właściciel klucza.",
  entityType: "role_assignment",
  idField: null,
  input: z.strictObject({
    memberId: idInput("ID osoby."),
    roleDefinitionId: idInput("ID definicji roli."),
    ...roleTargetShape,
    startedAt: dateInput(
      "Data początku, domyślnie dzisiaj (w nadchodzącej kadencji: jej początek). Rola działa od razu po zapisaniu, więc data z przyszłości jest możliwa tylko w nadchodzącej kadencji.",
    ),
    endedAt: dateInput(
      "Data końca, tylko przy dopisywaniu zakończonej roli do historii. Wymaga daty początku.",
    ),
  }),
  prepare: async (actor, { memberId, ...values }) => {
    assertSingleTarget(values);
    assertEndNotInFuture(values.endedAt);
    if (values.endedAt !== undefined && values.startedAt === undefined) {
      throw new OperationError(
        "invalid",
        "Podaj datę początku zakończonej roli.",
        "startedAt",
      );
    }
    await assertRoleStart(values.startedAt, values.boardTermId);
    return {
      change: await prepareAssignRole(actor, memberId, {
        startedAt: await defaultRoleStart(values.boardTermId),
        ...values,
      }),
      outcome: assignmentOutcome,
    };
  },
});

export const updateRoleAssignmentCommand = defineCommand({
  name: "update_role_assignment",
  title: "Zmień lub zakończ rolę",
  description:
    "Zmienia daty jednej roli w zarządzie, sekcji albo projekcie. Data końca kończy rolę i zostawia ją w historii. Wartość null w dacie końca przywraca zakończoną rolę. Aby wycofać rolę, która jeszcze się nie zaczęła (np. w nadchodzącej kadencji), podaj samą dzisiejszą datę końca; w historii zostanie jako jednodniowa. Ról w zarządzie i sekcjach nie zmienisz osobie z wyższymi uprawnieniami niż właściciel klucza.",
  entityType: "role_assignment",
  idField: "roleAssignmentId",
  input: z.strictObject({
    roleAssignmentId: idInput("ID przypisania roli, nie ID definicji roli."),
    startedAt: dateInput("Nowa data początku."),
    endedAt: dateInput(
      "Data końca, najpóźniej dzisiejsza. Wartość null przywraca rolę.",
    )
      .nullable()
      .meta({
        description:
          "Data końca RRRR-MM-DD, najpóźniej dzisiejsza. Wartość null przywraca rolę.",
      }),
  }),
  prepare: async (actor, { roleAssignmentId, ...values }) => {
    assertAnyChange(values);
    assertEndNotInFuture(values.endedAt);
    if (values.startedAt !== undefined) {
      const current = await db.query.roleAssignment.findFirst({
        columns: { boardTermId: true },
        where: eq(roleAssignment.id, roleAssignmentId),
      });
      if (current === undefined) {
        throw new OperationError(
          "not_found",
          "Nie znaleziono przypisania roli.",
        );
      }
      await assertRoleStart(values.startedAt, current.boardTermId);
    }
    return {
      change: await prepareUpdateRoleAssignment(
        actor,
        roleAssignmentId,
        nullToEmpty(values),
      ),
      outcome: assignmentOutcome,
    };
  },
});

export const roleCommands: WriteCommand[] = [
  assignRoleCommand,
  updateRoleAssignmentCommand,
];
