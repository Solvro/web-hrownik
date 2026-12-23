/** Safe to import in client code. */
export const TEAM_NAME_TAKEN_MESSAGE =
  "Zespół o tej nazwie już istnieje w tym projekcie.";

export const PROJECT_SLUG_TAKEN_MESSAGE = "Projekt z tym slugiem już istnieje.";

export const orgProjectsMessages = {
  not_configured: "Integracja z GitHubem nie jest skonfigurowana.",
  forbidden:
    "HRownik nie ma uprawnienia do odczytu tablic na GitHubie (uprawnienie organizacji „Projects: read”). Poproś administratora organizacji o jego nadanie.",
  error:
    "Nie udało się pobrać listy tablic z GitHuba. Spróbuj ponownie za chwilę.",
} as const;

export const SUBMITTED_REPORT_LOCKED_MESSAGE =
  "Sprawozdanie zostało przekazane zarządowi, więc link do niego może teraz zmienić tylko zarząd.";
