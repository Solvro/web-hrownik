import * as z from "zod";

import type { member } from "@/db/schema/members";
import type { Actor } from "@/lib/actor";
import {
  prepareCreateMember,
  prepareUpdateMember,
} from "@/lib/members/operations";
import { OperationError } from "@/lib/operation-error";
import { can } from "@/lib/permissions";
import {
  memberSelfEditSchema,
  memberStatusOptions,
  studyYearOptions,
} from "@/lib/schemas/members";

import { dateInput } from "./dates";
import type { WriteCommand } from "./define";
import { defineCommand } from "./define";
import { assertAnyChange, clearableText, idInput, nullToEmpty } from "./input";
import { assertSingleTarget, roleTargetShape } from "./roles";

const emailsInputSchema = z.array(
  z.strictObject({
    email: z.string().trim().meta({ description: "Adres e-mail." }),
    kind: z.enum(["login", "notification"]).meta({
      description:
        "login: adres, którym osoba loguje się do HRownika; notification: adres do powiadomień.",
    }),
  }),
);

const statusInputSchema = z.enum(memberStatusOptions).meta({
  description:
    "Status w kole: new (nowy), active (aktywny), inactive (nieaktywny), honorary (honorowy).",
});

const profileShape = {
  parentId: idInput("ID osoby wprowadzającej („rodzica”). Null czyści pole.")
    .nullable()
    .optional(),
  githubUsername: clearableText("Login GitHub."),
  discordHandleHint: clearableText(
    "Nazwa na Discordzie. Służy tylko jako podpowiedź przy łączeniu konta.",
  ),
  facebookUrl: clearableText("Adres profilu na Facebooku."),
  linkedinUrl: clearableText("Adres profilu na LinkedInie."),
  instagramUrl: clearableText("Adres profilu na Instagramie."),
  websiteUrl: clearableText("Adres strony internetowej."),
  photoUrl: clearableText("Adres zdjęcia."),
  studentIndex: clearableText("Numer indeksu."),
  studyDepartment: clearableText("Wydział."),
  studyField: clearableText("Kierunek studiów."),
  studyYear: z
    .enum(studyYearOptions)
    .nullable()
    .optional()
    .meta({ description: "Rok studiów. Wartość null czyści pole." }),
  bio: clearableText("Opis osoby."),
  hrNotes: clearableText("Notatki HR, widoczne tylko dla zarządu."),
};

function memberOutcome({ id, fullName, status }: typeof member.$inferSelect) {
  return {
    data: { id, fullName, status },
    revalidate: ["/members", `/members/${id}`],
  };
}

/**
 * Without `members:write` the shared operation keeps only self-editable
 * fields. A form never offers the others; a caller naming one must be told.
 */
function assertFieldsEditable(actor: Actor, values: Record<string, unknown>) {
  if (can(actor.permissions, "members", "write")) {
    return;
  }
  const refused = Object.keys(values).filter(
    (name) =>
      values[name] !== undefined &&
      !Object.hasOwn(memberSelfEditSchema.shape, name),
  );
  if (refused.length > 0) {
    throw new OperationError(
      "forbidden",
      `Brak uprawnień do zmiany pól: ${refused.join(", ")}.`,
    );
  }
}

export const createMemberCommand = defineCommand({
  name: "create_member",
  title: "Dodaj członka",
  description:
    "Dodaje osobę do koła, opcjonalnie od razu z rolami w sekcjach lub zarządzie. Może wysłać zaproszenia na Discorda i GitHuba. Role projektowe nadaje się osobno.",
  entityType: "member",
  idField: null,
  input: z.strictObject({
    fullName: z.string().trim().meta({ description: "Imię i nazwisko." }),
    status: statusInputSchema,
    emails: emailsInputSchema.meta({
      description: "Adresy e-mail, co najmniej jeden.",
    }),
    ...profileShape,
    roleAssignments: z
      .array(
        z.strictObject({
          roleDefinitionId: idInput("ID definicji roli."),
          boardTermId: roleTargetShape.boardTermId,
          sectionId: roleTargetShape.sectionId,
          startedAt: dateInput("Data początku, domyślnie dzisiaj."),
        }),
      )
      .optional()
      .meta({ description: "Role w sekcjach lub zarządzie nadane od razu." }),
  }),
  prepare: async (actor, { roleAssignments = [], ...values }) => {
    const held = new Set<string>();
    for (const role of roleAssignments) {
      assertSingleTarget(role);
      const key = JSON.stringify([
        role.roleDefinitionId,
        role.boardTermId,
        role.sectionId,
      ]);
      if (held.has(key)) {
        throw new OperationError(
          "invalid",
          "Ta sama rola jest podana dwa razy.",
        );
      }
      held.add(key);
    }
    const { change, afterCommit } = await prepareCreateMember(actor, {
      ...nullToEmpty(values),
      roleAssignments,
    });
    return { change, afterCommit, outcome: memberOutcome };
  },
});

export const updateMemberCommand = defineCommand({
  name: "update_member",
  title: "Zmień dane członka",
  description:
    "Zmienia dane lub status osoby. Pominięte pola pozostają bez zmian. Gdy ktoś odchodzi z koła, ustaw status inactive. Role zmienia się osobnymi operacjami.",
  entityType: "member",
  idField: "memberId",
  input: z.strictObject({
    memberId: idInput("ID osoby."),
    fullName: z
      .string()
      .trim()
      .optional()
      .meta({ description: "Imię i nazwisko." }),
    status: statusInputSchema.optional(),
    emails: emailsInputSchema.optional().meta({
      description:
        "Pełna lista adresów e-mail. Zastępuje obecną, więc podaj też adresy, które mają zostać.",
    }),
    ...profileShape,
  }),
  prepare: async (actor, { memberId, ...values }) => {
    assertAnyChange(values);
    const change = await prepareUpdateMember(
      actor,
      memberId,
      nullToEmpty(values),
    );
    assertFieldsEditable(actor, values);
    return { change, outcome: memberOutcome };
  },
});

export const memberCommands: WriteCommand[] = [
  createMemberCommand,
  updateMemberCommand,
];
