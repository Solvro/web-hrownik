import * as z from "zod";

import { OperationError } from "@/lib/operation-error";

/*
 * Building blocks of command inputs. Field rules live in the form schemas the
 * shared operations parse with; inputs only describe the shape, so errors stay
 * the same in the UI and the API.
 */

export function idInput(description: string) {
  return z.string().trim().min(1).max(200).meta({ description });
}

/** An optional text field of an edit: omitted = unchanged, null = cleared. */
export function clearableText(description: string) {
  return z
    .string()
    .trim()
    .nullable()
    .optional()
    .meta({ description: `${description} Wartość null czyści pole.` });
}

/** An optional text field when creating; null is the same as omitting it. */
export function optionalText(description: string) {
  return z.string().trim().nullable().optional().meta({ description });
}

/** Forms represent an empty field as "", the API as null. */
export function nullToEmpty<T extends Record<string, unknown>>(
  values: T,
): {
  [Key in keyof T]: Exclude<T[Key], null> | (null extends T[Key] ? "" : never);
} {
  return Object.fromEntries(
    Object.entries(values).map(([name, value]) => [
      name,
      value === null ? "" : value,
    ]),
  ) as ReturnType<typeof nullToEmpty<T>>;
}

/** An edit that names no field is a mistake, not a success. */
export function assertAnyChange(values: Record<string, unknown>): void {
  if (Object.values(values).every((value) => value === undefined)) {
    throw new OperationError(
      "invalid",
      "Podaj co najmniej jedno pole do zmiany.",
    );
  }
}
