import { eq } from "drizzle-orm";
import * as z from "zod";

import { db } from "@/db";
import { boardTerm } from "@/db/schema/boards";
import type { member } from "@/db/schema/members";
import { roleDefinition } from "@/db/schema/roles";
import { section } from "@/db/schema/sections";
import type { Actor } from "@/lib/actor";
import {
  prepareCreateMember,
  prepareUpdateMember,
} from "@/lib/members/operations";
import { resolveRoleTarget } from "@/lib/members/role-assignments";
import { OperationError } from "@/lib/operation-error";
import { can } from "@/lib/permissions";
import {
  memberSelfEditSchema,
  memberStatusOptions,
  studyYearOptions,
} from "@/lib/schemas/members";

import { assertRoleStart, dateInput, defaultRoleStart } from "./dates";
import type { WriteCommand } from "./define";
import { defineCommand } from "./define";
import {
  assertAnyChange,
  clearableText,
  idInput,
  nullToEmpty,
  optionalText,
} from "./input";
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

/** `text` decides what null means: clearing on edit, nothing on creation. */
function profileShape(text: typeof clearableText) {
  return {
    parentId: idInput("ID osoby wprowadzającej („rodzica”).")
      .nullable()
      .optional()
      .meta({ description: "ID osoby wprowadzającej („rodzica”)." }),
    githubUsername: text("Login GitHub."),
    discordHandleHint: text(
      "Nazwa na Discordzie. Służy tylko jako podpowiedź przy łączeniu konta.",
    ),
    facebookUrl: text("Adres profilu na Facebooku."),
    linkedinUrl: text("Adres profilu na LinkedInie."),
    instagramUrl: text("Adres profilu na Instagramie."),
    websiteUrl: text("Adres strony internetowej."),
    photoUrl: text("Adres zdjęcia."),
    studentIndex: text("Numer indeksu."),
    studyDepartment: text("Wydział."),
    studyField: text("Kierunek studiów."),
    studyYear: z
      .enum(studyYearOptions)
      .nullable()
      .optional()
      .meta({ description: "Rok studiów." }),
    bio: text("Opis osoby."),
    showOnWebsite: z.boolean().optional().meta({
      description:
        "Zgoda na publiczne pokazywanie osoby na stronie Solvro i w dokumentacji.",
    }),
    hrNotes: text("Notatki HR, widoczne tylko dla zarządu."),
  };
}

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

/**
 * Checks one starting role up front, so a refusal names the entry it is
 * about instead of a field the command doesn't have.
 */
async function assertRoleTargetExists(
  role: { roleDefinitionId: string; boardTermId?: string; sectionId?: string },
  prefix: string,
): Promise<void> {
  const definition = await db.query.roleDefinition.findFirst({
    where: eq(roleDefinition.id, role.roleDefinitionId),
  });
  if (definition === undefined) {
    throw new OperationError(
      "not_found",
      "Nie znaleziono wybranej roli.",
      `${prefix}.roleDefinitionId`,
    );
  }
  try {
    resolveRoleTarget(definition.scope, role);
  } catch (error) {
    if (error instanceof OperationError) {
      throw new OperationError(
        error.code,
        error.message,
        `${prefix}.${error.field ?? "roleDefinitionId"}`,
      );
    }
    throw error;
  }
  const missing =
    role.sectionId !== undefined &&
    (await db.query.section.findFirst({
      where: eq(section.id, role.sectionId),
    })) === undefined
      ? { field: "sectionId", message: "Nie znaleziono sekcji." }
      : role.boardTermId !== undefined &&
          (await db.query.boardTerm.findFirst({
            where: eq(boardTerm.id, role.boardTermId),
          })) === undefined
        ? { field: "boardTermId", message: "Nie znaleziono kadencji zarządu." }
        : null;
  if (missing !== null) {
    throw new OperationError(
      "not_found",
      missing.message,
      `${prefix}.${missing.field}`,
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
    ...profileShape(optionalText),
    roleAssignments: z
      .array(
        z.strictObject({
          roleDefinitionId: idInput("ID definicji roli."),
          boardTermId: roleTargetShape.boardTermId,
          sectionId: roleTargetShape.sectionId,
          startedAt: dateInput("Data początku, domyślnie dzisiaj."),
        }),
      )
      .max(50)
      .optional()
      .meta({ description: "Role w sekcjach lub zarządzie nadane od razu." }),
  }),
  prepare: async (actor, { roleAssignments = [], ...values }) => {
    for (const [index, role] of roleAssignments.entries()) {
      const prefix = `roleAssignments.${String(index)}`;
      assertSingleTarget(role, prefix);
      await assertRoleTargetExists(role, prefix);
      await assertRoleStart(
        role.startedAt,
        role.boardTermId,
        `${prefix}.startedAt`,
      );
    }
    const { change, afterCommit } = await prepareCreateMember(actor, {
      ...nullToEmpty(values),
      roleAssignments: await Promise.all(
        roleAssignments.map(async (role) => ({
          startedAt: await defaultRoleStart(role.boardTermId),
          ...role,
        })),
      ),
    });
    return { change, afterCommit, outcome: memberOutcome };
  },
});

export const updateMemberCommand = defineCommand({
  name: "update_member",
  title: "Zmień dane członka",
  description:
    "Zmienia dane lub status osoby. Pominięte pola pozostają bez zmian. Gdy ktoś odchodzi z koła, ustaw status inactive. Role zmienia się osobnymi operacjami. Nie zmienisz osoby z wyższymi uprawnieniami niż właściciel klucza.",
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
    ...profileShape(clearableText),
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
