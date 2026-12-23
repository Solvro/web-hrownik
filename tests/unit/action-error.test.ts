import { afterEach, describe, expect, it, vi } from "vitest";
import * as z from "zod";

import { describeActionError, genericActionError } from "@/lib/action-error";
import { OperationError } from "@/lib/operation-error";
import {
  ACCOUNT_LINK_DENIED,
  BOARD_TERM_SWITCH_DENIED,
  HIGHER_MEMBER_DENIED,
  HIGHER_SECTION_MEMBER_DENIED,
  ROLE_HIERARCHY_DENIED,
  SIGN_IN_DENIED,
} from "@/lib/roles/messages";

function zodError() {
  return z.object({ name: z.string().trim() }).safeParse({ name: 1 }).error;
}

describe("describeActionError", () => {
  afterEach(() => vi.unstubAllGlobals());

  it.each([
    new Error("Minified React error #441; visit https://react.dev/errors/441"),
    new Error(
      "An error occurred in the Server Components render. The specific message is omitted in production builds to avoid leaking sensitive details.",
    ),
    new Error(" "),
    new Error("Cannot read properties of undefined (reading 'id')"),
    new Error("Something exploded"),
    undefined,
    { foo: "bar" },
  ])("falls back to a generic message for %s", (error) => {
    expect(describeActionError(error)).toEqual(genericActionError);
  });

  it.each([
    [new TypeError("Failed to fetch"), "Brak połączenia z serwerem"],
    [new TypeError("Load failed"), "Brak połączenia z serwerem"],
    [
      new Error(
        'Server Action "abc" was not found on the server. \nRead more: https://nextjs.org/docs/messages/failed-to-find-server-action',
      ),
      "Aplikacja została zaktualizowana",
    ],
    [
      new Error("An unexpected response was received from the server."),
      "Serwer chwilowo nie odpowiada",
    ],
    [new Error("Body exceeded 1 MB limit"), "Przesłane dane są zbyt duże"],
    [new Error("Unauthorized"), "Sesja wygasła"],
    [
      new Error(
        'duplicate key value violates unique constraint "members_email_unique"',
      ),
      "Taki wpis już istnieje",
    ],
    [
      new Error(
        'update or delete on table "teams" violates foreign key constraint "x"',
      ),
      "Operacja narusza powiązane dane",
    ],
    [
      new Error("could not serialize access due to concurrent update"),
      "Nie udało się wykonać operacji",
    ],
    [zodError(), "Nieprawidłowe dane"],
  ])("maps %s to a category", (error, title) => {
    expect(describeActionError(error).title).toBe(title);
  });

  it.each([
    ROLE_HIERARCHY_DENIED,
    BOARD_TERM_SWITCH_DENIED,
    "ROLE_HIERARCHY_DENIED",
    "BOARD_TERM_SWITCH_DENIED",
  ])("explains hierarchy denial: %s", (message) => {
    const result = describeActionError(new Error(message));
    expect(result.title).toBe("Brak uprawnień");
    expect(result.description).toMatch(/rol|kadencję/u);
    expect(result.description).not.toContain("DENIED");
  });

  it.each([
    HIGHER_MEMBER_DENIED,
    HIGHER_SECTION_MEMBER_DENIED,
    ACCOUNT_LINK_DENIED,
    SIGN_IN_DENIED,
  ])("titles a protected person's refusal as missing rights: %s", (message) => {
    expect(
      describeActionError(new OperationError("forbidden", message)),
    ).toEqual({ title: "Brak uprawnień", description: message });
  });

  it("treats the browser being offline as a network error", () => {
    vi.stubGlobal("navigator", { onLine: false });

    expect(describeActionError(new Error("Coś")).title).toBe(
      "Brak połączenia z serwerem",
    );
  });

  it("explains that the GitHub integration is not configured", () => {
    expect(
      describeActionError(
        new Error("Integracja z GitHubem nie jest skonfigurowana."),
      ).description,
    ).toBe("Integracja z GitHubem nie jest skonfigurowana.");
  });

  it.each([
    ["Nie znaleziono roli członka sekcji.", "Nie znaleziono"],
    ["Nie znaleziono roli.", "Nie znaleziono"],
    ["Tylko zarząd może tworzyć projekty.", "Brak uprawnień"],
    ["Brak uprawnień do edycji tego profilu.", "Brak uprawnień"],
    ["Podaj nazwę zespołu.", "Nie udało się wykonać operacji"],
    ["Nie znaleziono repozytorium na GitHubie.", "Nie znaleziono"],
    [
      "Nie znaleziono repozytorium na GitHubie — mogło zostać usunięte albo aplikacja straciła do niego dostęp.",
      "Nie znaleziono",
    ],
    [
      "Nie udało się pobrać listy repozytoriów z GitHuba. Spróbuj ponownie za chwilę.",
      "Nie udało się wykonać operacji",
    ],
  ])("keeps intentional Polish message %s", (message, title) => {
    expect(describeActionError(new Error(message))).toEqual({
      title,
      description: message,
    });
  });

  it("keeps the link in a refusal written for the person", () => {
    const message =
      "Repozytorium Solvro/x mogło jednak powstać (https://github.com/Solvro/x). Nie twórz go ponownie.";
    expect(
      describeActionError(new OperationError("conflict", message)),
    ).toEqual({
      title: "Nie udało się wykonać operacji",
      description: message,
    });
    expect(describeActionError(new Error(`oops ${message}`)).title).toBe(
      "Coś poszło nie tak",
    );
  });

  it("shows a refusal whose message production stripped", () => {
    const { digest } = new OperationError(
      "conflict",
      "Ta osoba ma już tę rolę.",
    );
    const received = Object.assign(
      new Error(
        "An error occurred in the Server Components render. The specific message is omitted in production builds.",
      ),
      { digest },
    );
    expect(describeActionError(received).description).toBe(
      "Ta osoba ma już tę rolę.",
    );
  });
});
