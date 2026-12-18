import * as z from "zod";

import { STALE_PREVIEW_MESSAGE } from "@/lib/access/messages";
import { isSerializationFailure } from "@/lib/access/retry";
import { describeActionError, genericActionError } from "@/lib/action-error";
import type { OperationErrorCode } from "@/lib/operation-error";
import { OperationError } from "@/lib/operation-error";
import { isRoleAuthorityError } from "@/lib/roles/messages";

export type ApiErrorCode = OperationErrorCode | "internal";

export interface ApiErrorBody {
  code: ApiErrorCode;
  error: string;
  /** Validation problems by field path. */
  issues?: { path: string; message: string }[];
}

export const API_ERROR_STATUS: Record<ApiErrorCode, number> = {
  invalid: 400,
  forbidden: 403,
  not_found: 404,
  conflict: 409,
  internal: 500,
};

/** drizzle wraps driver errors, keeping the original in `cause`. */
function postgresError(
  error: unknown,
): { code: string; constraint: string | null } | null {
  for (const candidate of [
    error,
    (error as { cause?: unknown } | null)?.cause,
  ]) {
    const code = (candidate as { code?: unknown } | null | undefined)?.code;
    if (typeof code === "string" && /^[0-9A-Z]{5}$/u.test(code)) {
      const { constraint_name: constraint } = candidate as {
        constraint_name?: unknown;
      };
      return {
        code,
        constraint: typeof constraint === "string" ? constraint : null,
      };
    }
  }
  return null;
}

/** Says which value is the problem, so a client can correct the request. */
const CONSTRAINT_ERRORS: Partial<
  Record<string, { code: ApiErrorCode; error: string; path: string }>
> = {
  section_name_unique: {
    code: "conflict",
    error: "Sekcja o tej nazwie już istnieje.",
    path: "name",
  },
  project_slug_unique: {
    code: "conflict",
    error: "Projekt z tym slugiem już istnieje.",
    path: "slug",
  },
  member_email_email_unique: {
    code: "conflict",
    error: "Ten adres e-mail jest już przypisany albo podany dwa razy.",
    path: "emails",
  },
  member_parent_id_member_id_fk: {
    code: "not_found",
    error: "Nie znaleziono osoby podanej w parentId.",
    path: "parentId",
  },
  role_assignment_section_id_section_id_fk: {
    code: "not_found",
    error: "Nie znaleziono sekcji.",
    path: "sectionId",
  },
  role_assignment_board_term_id_board_term_id_fk: {
    code: "not_found",
    error: "Nie znaleziono kadencji zarządu.",
    path: "boardTermId",
  },
};

const POSTGRES_ERRORS: Partial<
  Record<string, { code: ApiErrorCode; error: string }>
> = {
  "23505": {
    code: "conflict",
    error: "Taki wpis już istnieje.",
  },
  "23503": {
    code: "conflict",
    error:
      "Operacja odwołuje się do danych, których nie ma, albo narusza powiązania.",
  },
  // Characters Postgres can't store, e.g. NUL.
  "22021": { code: "invalid", error: "Dane zawierają niedozwolone znaki." },
};

function describeIssue(issue: z.core.$ZodIssue) {
  const path = issue.path.map(String);
  // The shared message is written for a form; a client needs the field's name.
  return issue.code === "unrecognized_keys"
    ? issue.keys.map((key) => ({
        path: [...path, key].join("."),
        message: "Nieznane pole.",
      }))
    : [{ path: path.join("."), message: issue.message }];
}

function refusalCode(message: string): ApiErrorCode {
  if (/^(?:brak uprawnień|tylko zarząd)/iu.test(message)) {
    return "forbidden";
  }
  return /^nie znaleziono/iu.test(message) ? "not_found" : "invalid";
}

/** What an API or MCP client sees. Technical details only go to the log. */
export function describeApiError(error: unknown): ApiErrorBody {
  if (error instanceof OperationError) {
    return error.field === undefined
      ? { code: error.code, error: error.message }
      : {
          code: error.code,
          error: error.message,
          issues: [{ path: error.field, message: error.message }],
        };
  }
  if (error instanceof z.ZodError) {
    return {
      code: "invalid",
      error: "Nieprawidłowe dane.",
      issues: error.issues.flatMap((issue) => describeIssue(issue)),
    };
  }
  if (isRoleAuthorityError(error)) {
    return { code: "forbidden", error: (error as Error).message };
  }
  if (error instanceof Error && error.message === STALE_PREVIEW_MESSAGE) {
    return { code: "conflict", error: error.message };
  }
  if (isSerializationFailure(error)) {
    return {
      code: "conflict",
      error: "Dane zmieniły się w międzyczasie. Spróbuj ponownie.",
    };
  }
  const postgres = postgresError(error);
  const violated = CONSTRAINT_ERRORS[postgres?.constraint ?? ""];
  if (violated !== undefined) {
    const { path, ...described } = violated;
    return { ...described, issues: [{ path, message: described.error }] };
  }
  const known = POSTGRES_ERRORS[postgres?.code ?? ""];
  if (known !== undefined) {
    return known;
  }

  const described = describeActionError(error);
  // An untyped Polish sentence thrown by our own code is still a refusal.
  if (error instanceof Error && described.description === error.message) {
    return { code: refusalCode(error.message), error: error.message };
  }
  // The wrapper's message repeats the query parameters, so log the cause.
  console.error(
    "[api] unexpected error",
    error instanceof Error && error.cause !== undefined ? error.cause : error,
  );
  return {
    code: "internal",
    error: `${genericActionError.title}. Spróbuj ponownie za chwilę.`,
  };
}
