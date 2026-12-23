import * as z from "zod";

import type { NumericForms } from "@/lib/polish";
import { declineNumeric } from "@/lib/polish";

/**
 * Friendly Polish fallback messages for every Zod issue, written for
 * non-technical users. Applied once per runtime (see `configureZodPolish`),
 * so schemas don't need a message for generic rules like `.max(80)` or
 * `z.url()`. Messages passed explicitly to a schema still take precedence.
 */

const characters: NumericForms = {
  singular: "znak",
  paucal: "znaki",
  plural: "znaków",
};

const items: NumericForms = {
  singular: "pozycję",
  paucal: "pozycje",
  plural: "pozycji",
};

const requiredMessage = "To pole jest wymagane.";
const invalidMessage = "Nieprawidłowa wartość.";

function isEmpty(input: unknown): boolean {
  return (
    input === undefined ||
    input === null ||
    (typeof input === "string" && input.trim() === "")
  );
}

function formatBound(value: number | bigint, origin: string): string {
  if (origin === "date") {
    return new Date(Number(value)).toLocaleDateString("pl-PL");
  }
  return value.toString();
}

function formatFileSize(bytes: number): string {
  const megabytes = bytes / (1024 * 1024);
  if (megabytes >= 1) {
    return `${Number(megabytes.toFixed(1)).toString()} MB`;
  }
  return `${Math.round(bytes / 1024).toString()} KB`;
}

const formatMessages: Partial<Record<string, string>> = {
  email: "Podaj poprawny adres e-mail.",
  url: "Podaj poprawny adres URL, np. https://…",
  date: "Podaj poprawną datę.",
  datetime: "Podaj poprawną datę i godzinę.",
  time: "Podaj poprawną godzinę.",
  duration: "Podaj poprawny czas trwania.",
  uuid: "Nieprawidłowy identyfikator.",
  guid: "Nieprawidłowy identyfikator.",
  cuid: "Nieprawidłowy identyfikator.",
  cuid2: "Nieprawidłowy identyfikator.",
  ulid: "Nieprawidłowy identyfikator.",
  nanoid: "Nieprawidłowy identyfikator.",
  emoji: "Wpisz emoji.",
  e164: "Podaj poprawny numer telefonu.",
};

function tooSmall(
  issue: z.core.$ZodRawIssue<z.core.$ZodIssueTooSmall>,
): string {
  const { minimum, inclusive = true, origin } = issue;
  const bound = Number(minimum);
  if (origin === "string") {
    if (issue.exact === true) {
      return `Wpisz dokładnie ${declineNumeric(bound, characters)}.`;
    }
    return bound <= 1 || isEmpty(issue.input)
      ? requiredMessage
      : `Wpisz co najmniej ${declineNumeric(bound, characters)}.`;
  }
  if (origin === "array" || origin === "set") {
    return bound <= 1
      ? "Dodaj co najmniej jedną pozycję."
      : `Dodaj co najmniej ${declineNumeric(bound, items)}.`;
  }
  if (origin === "file") {
    return "Wybrany plik jest pusty.";
  }
  const value = formatBound(minimum, origin);
  if (origin === "date") {
    return inclusive
      ? `Data nie może być wcześniejsza niż ${value}.`
      : `Data musi być późniejsza niż ${value}.`;
  }
  return inclusive
    ? `Wartość musi wynosić co najmniej ${value}.`
    : `Wartość musi być większa niż ${value}.`;
}

function tooBig(issue: z.core.$ZodRawIssue<z.core.$ZodIssueTooBig>): string {
  const { maximum, inclusive = true, origin } = issue;
  const bound = Number(maximum);
  if (origin === "string") {
    return issue.exact === true
      ? `Wpisz dokładnie ${declineNumeric(bound, characters)}.`
      : `Wpisz maksymalnie ${declineNumeric(bound, characters)}.`;
  }
  if (origin === "array" || origin === "set") {
    return `Możesz dodać maksymalnie ${declineNumeric(bound, items)}.`;
  }
  if (origin === "file") {
    return `Plik jest za duży (maks. ${formatFileSize(bound)}).`;
  }
  const value = formatBound(maximum, origin);
  if (origin === "date") {
    return inclusive
      ? `Data nie może być późniejsza niż ${value}.`
      : `Data musi być wcześniejsza niż ${value}.`;
  }
  return inclusive
    ? `Wartość może wynosić maksymalnie ${value}.`
    : `Wartość musi być mniejsza niż ${value}.`;
}

const invalidTypeMessages: Partial<Record<string, string>> = {
  int: "Podaj liczbę całkowitą.",
  number: "Podaj liczbę.",
  bigint: "Podaj liczbę.",
  date: "Podaj poprawną datę.",
};

function invalidType(
  issue: z.core.$ZodRawIssue<z.core.$ZodIssueInvalidType>,
): string {
  if (isEmpty(issue.input)) {
    return requiredMessage;
  }
  return invalidTypeMessages[issue.expected] ?? invalidMessage;
}

export const polishErrorMap: z.core.$ZodErrorMap = (issue) => {
  switch (issue.code) {
    case "invalid_type": {
      return invalidType(issue);
    }
    case "too_small": {
      return tooSmall(issue);
    }
    case "too_big": {
      return tooBig(issue);
    }
    case "invalid_format": {
      return formatMessages[issue.format] ?? "Nieprawidłowy format.";
    }
    case "invalid_value": {
      return isEmpty(issue.input)
        ? "Wybierz jedną z opcji."
        : "Wybierz jedną z dostępnych opcji.";
    }
    case "not_multiple_of": {
      return `Wartość musi być wielokrotnością liczby ${issue.divisor.toString()}.`;
    }
    case "unrecognized_keys": {
      return "Formularz zawiera nieoczekiwane pola. Odśwież stronę i spróbuj ponownie.";
    }
    case "invalid_key":
    case "invalid_element":
    case "invalid_union":
    case "custom": {
      return invalidMessage;
    }
  }
};

/** Makes every Zod schema in this runtime report friendly Polish messages. */
export function configureZodPolish(): void {
  z.config({ customError: polishErrorMap });
}
