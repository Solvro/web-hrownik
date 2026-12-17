import * as z from "zod";

import type { section } from "@/db/schema/sections";
import {
  prepareCreateSection,
  prepareUpdateSection,
} from "@/lib/sections/operations";

import { defineCommand } from "./define";
import {
  assertAnyChange,
  clearableText,
  idInput,
  nullToEmpty,
  optionalText,
} from "./input";

function sectionOutcome({
  id,
  name,
  description,
}: typeof section.$inferSelect) {
  return {
    data: { id, name, description },
    revalidate: ["/sections", `/sections/${id}`],
  };
}

export const createSectionCommand = defineCommand({
  name: "create_section",
  title: "Dodaj sekcję",
  description: "Tworzy nową sekcję koła.",
  entityType: "section",
  idField: null,
  input: z.strictObject({
    name: z
      .string()
      .trim()
      .meta({ description: "Nazwa sekcji, niepowtarzalna." }),
    description: optionalText("Krótki opis sekcji."),
  }),
  prepare: (actor, input) => ({
    change: prepareCreateSection(actor, nullToEmpty(input)),
    outcome: sectionOutcome,
  }),
});

export const updateSectionCommand = defineCommand({
  name: "update_section",
  title: "Zmień sekcję",
  description:
    "Zmienia nazwę lub opis sekcji. Pominięte pola pozostają bez zmian. Skład sekcji zmienia się przez role jej członków.",
  entityType: "section",
  idField: "sectionId",
  input: z.strictObject({
    sectionId: idInput("ID sekcji."),
    name: z
      .string()
      .trim()
      .optional()
      .meta({ description: "Nowa nazwa sekcji." }),
    description: clearableText("Nowy opis sekcji."),
  }),
  prepare: (actor, { sectionId, ...values }) => {
    assertAnyChange(values);
    return {
      change: prepareUpdateSection(actor, sectionId, nullToEmpty(values)),
      outcome: sectionOutcome,
    };
  },
});
