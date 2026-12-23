import { refusalMessage } from "@/lib/operation-error";
import {
  ACCOUNT_LINK_DENIED,
  BOARD_TERM_SWITCH_DENIED,
  HIGHER_BULK_MEMBERS_DENIED,
  HIGHER_MEMBER_DENIED,
  HIGHER_SECTION_MEMBER_DENIED,
  ROLE_HIERARCHY_DENIED,
  SIGN_IN_DENIED,
  UPCOMING_TERM_DENIED,
} from "@/lib/roles/messages";

/**
 * Turns anything thrown by a server action (or the request carrying it) into
 * a short, user-facing Polish message. Technical details never reach the UI:
 * known failure classes get a category message, intentional Polish messages
 * thrown by our actions are kept, everything else gets a generic fallback.
 */

export interface ActionErrorMessage {
  title: string;
  description: string;
}

const contactHint =
  "Jeśli problem się powtarza, skontaktuj się z Konradem lub Kamilem.";

export const genericActionError: ActionErrorMessage = {
  title: "Coś poszło nie tak",
  description: `Spróbuj ponownie za chwilę. ${contactHint}`,
};

const networkError: ActionErrorMessage = {
  title: "Brak połączenia z serwerem",
  description: "Sprawdź połączenie z internetem i spróbuj ponownie.",
};

const serverUnavailableError: ActionErrorMessage = {
  title: "Serwer chwilowo nie odpowiada",
  description: `Spróbuj ponownie za chwilę. ${contactHint}`,
};

const outdatedClientError: ActionErrorMessage = {
  title: "Aplikacja została zaktualizowana",
  description: "Odśwież stronę i spróbuj ponownie.",
};

const invalidDataError: ActionErrorMessage = {
  title: "Nieprawidłowe dane",
  description: "Sprawdź wprowadzone wartości i spróbuj ponownie.",
};

const sessionError: ActionErrorMessage = {
  title: "Sesja wygasła",
  description: "Zaloguj się ponownie, aby kontynuować.",
};

const payloadTooLargeError: ActionErrorMessage = {
  title: "Przesłane dane są zbyt duże",
  description: "Zmniejsz plik lub liczbę wierszy i spróbuj ponownie.",
};

const duplicateError: ActionErrorMessage = {
  title: "Taki wpis już istnieje",
  description: "Sprawdź, czy nie dodajesz tego samego elementu drugi raz.",
};

const relatedDataError: ActionErrorMessage = {
  title: "Operacja narusza powiązane dane",
  description:
    "Ten element jest powiązany z innymi danymi. Usuń najpierw powiązania lub odśwież stronę.",
};

const forbiddenTitle = "Brak uprawnień";
const notFoundTitle = "Nie znaleziono";
const failedTitle = "Nie udało się wykonać operacji";

interface Rule {
  test: RegExp;
  result: ActionErrorMessage;
}

/** Order matters: the first matching rule wins. */
const technicalRules: Rule[] = [
  {
    test: /^INVALID_EMAIL_OR_PASSWORD$/u,
    result: {
      title: "Nie udało się zalogować",
      description:
        "Sprawdź adres e-mail i hasło, a następnie spróbuj ponownie.",
    },
  },
  {
    test: /failed to fetch|networkerror|network request failed|load failed|fetch failed|err_network|err_internet_disconnected|econnrefused|econnreset|etimedout/iu,
    result: networkError,
  },
  {
    test: /failed to find server action|server action .* was not found|chunkloaderror|loading chunk .* failed/iu,
    result: outdatedClientError,
  },
  {
    test: /unexpected response was received from the server|bad gateway|service unavailable|gateway timeout/iu,
    result: serverUnavailableError,
  },
  {
    test: /body exceeded|payload too large|request entity too large/iu,
    result: payloadTooLargeError,
  },
  {
    test: /^unauthori[sz]ed$|unauthenticated|not authenticated|session expired/iu,
    result: sessionError,
  },
  {
    test: /^integracja z githubem nie jest skonfigurowana\.$/iu,
    result: {
      title: "Integracja wyłączona",
      description: "Integracja z GitHubem nie jest skonfigurowana.",
    },
  },
  {
    test: /could not serialize access|serialization failure/iu,
    result: {
      title: failedTitle,
      description: "Dane zmieniły się w międzyczasie. Spróbuj ponownie.",
    },
  },
  { test: /duplicate key|unique constraint/iu, result: duplicateError },
  { test: /foreign key constraint/iu, result: relatedDataError },
];

/** Errors React/Next deliberately strip in production. */
const redactedMessage =
  /^minified react error #\d+|omitted in production builds|an error occurred in the server components render/iu;

/** Anything that smells like code, stack traces, SQL or URLs. */
const technicalMarkers =
  /[{}<>[\]=;`|\\]|https?:\/\/|\n\s*at\s|\b(?:undefined|null|NaN|TypeError|ReferenceError|SyntaxError|Error:|stack|digest|select|insert|update|delete from|relation|column)\b/iu;

/** Our actions throw Polish sentences on purpose; those are safe to show. */
const polishLetters = /[ąćęłńóśźż]/iu;

function isZodLike(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    ((error as { name?: unknown }).name === "ZodError" ||
      Array.isArray((error as { issues?: unknown }).issues))
  );
}

function messageOf(error: unknown): string {
  const refusal = refusalMessage(error);
  if (refusal !== null) {
    return refusal.trim();
  }
  if (error instanceof Error) {
    return error.message.trim();
  }
  if (typeof error === "string") {
    return error.trim();
  }
  return "";
}

function isOffline(): boolean {
  return (
    typeof navigator !== "undefined" &&
    "onLine" in navigator &&
    !navigator.onLine
  );
}

export function describeActionError(error: unknown): ActionErrorMessage {
  if (isOffline()) {
    return networkError;
  }
  if (isZodLike(error)) {
    return invalidDataError;
  }

  const message = messageOf(error);
  if (message === "" || redactedMessage.test(message)) {
    return genericActionError;
  }

  if (
    message === ROLE_HIERARCHY_DENIED ||
    message === "ROLE_HIERARCHY_DENIED"
  ) {
    return {
      title: forbiddenTitle,
      description:
        "Nie możesz zmienić tej roli lub grupy. Sprawdź, czy ma mniej uprawnień niż Twoja rola i czy możesz je wszystkie nadawać. Rolę na najwyższym poziomie może zmienić tylko inna osoba z zarządu.",
    };
  }
  if (
    message === BOARD_TERM_SWITCH_DENIED ||
    message === "BOARD_TERM_SWITCH_DENIED"
  ) {
    return {
      title: forbiddenTitle,
      description: "Aktywną kadencję może zmienić tylko osoba z zarządu.",
    };
  }

  if (
    message.startsWith(HIGHER_BULK_MEMBERS_DENIED) ||
    message === UPCOMING_TERM_DENIED ||
    message === HIGHER_MEMBER_DENIED ||
    message === HIGHER_SECTION_MEMBER_DENIED ||
    message === ACCOUNT_LINK_DENIED ||
    message === SIGN_IN_DENIED
  ) {
    return { title: forbiddenTitle, description: message };
  }

  for (const rule of technicalRules) {
    if (rule.test.test(message)) {
      return rule.result;
    }
  }

  // A refusal is written by hand for the person, so a link in it is meant.
  const intentional = refusalMessage(error) !== null;
  const isUserFacing =
    // Our "Nie znaleziono …" messages often have no Polish diacritics.
    (polishLetters.test(message) || /^nie znaleziono\s/iu.test(message)) &&
    (intentional || !technicalMarkers.test(message)) &&
    message.length <= (intentional ? 500 : 300);
  if (!isUserFacing) {
    return genericActionError;
  }

  if (/^(?:brak uprawnień|tylko zarząd)/iu.test(message)) {
    return { title: forbiddenTitle, description: message };
  }
  if (/^nie znaleziono/iu.test(message)) {
    return { title: notFoundTitle, description: message };
  }
  return { title: failedTitle, description: message };
}
