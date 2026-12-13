import { describe, expect, it } from "vitest";
import * as z from "zod";

import { apiKeyFormSchema } from "@/lib/schemas/api-keys";
import { memberFormSchema, memberSelfEditSchema } from "@/lib/schemas/members";
import { projectFormSchema } from "@/lib/schemas/projects";

// Configured globally for tests in tests/setup/zod-polish.ts, like the app's
// instrumentation files do for the server and the browser.

function firstMessage(schema: z.ZodType, input: unknown): string | undefined {
  return schema.safeParse(input).error?.issues[0]?.message;
}

describe("polish Zod error map", () => {
  it.each([
    [z.string().trim().min(1), "", "To pole jest wymagane."],
    [z.string().trim().min(2), "", "To pole jest wymagane."],
    [z.string().trim().min(2), "a", "Wpisz co najmniej 2 znaki."],
    [z.string().trim().min(5), "a", "Wpisz co najmniej 5 znaków."],
    [z.string().trim().max(1), "ab", "Wpisz maksymalnie 1 znak."],
    [z.string().trim().max(80), "a".repeat(81), "Wpisz maksymalnie 80 znaków."],
    [z.string().trim().length(6), "123", "Wpisz dokładnie 6 znaków."],
    [z.string().trim(), undefined, "To pole jest wymagane."],
    [z.string().trim(), 5, "Nieprawidłowa wartość."],
    [z.int(), 1.5, "Podaj liczbę całkowitą."],
    [z.number(), "abc", "Podaj liczbę."],
    [z.int().min(1), 0, "Wartość musi wynosić co najmniej 1."],
    [z.int().positive(), 0, "Wartość musi być większa niż 0."],
    [z.int().max(50), 51, "Wartość może wynosić maksymalnie 50."],
    [z.int().multipleOf(5), 7, "Wartość musi być wielokrotnością liczby 5."],
    [z.array(z.string().trim()).min(1), [], "Dodaj co najmniej jedną pozycję."],
    [
      z.array(z.string().trim()).max(2),
      ["a", "b", "c"],
      "Możesz dodać maksymalnie 2 pozycje.",
    ],
    [z.email(), "nope", "Podaj poprawny adres e-mail."],
    [z.url(), "nope", "Podaj poprawny adres URL, np. https://…"],
    [z.iso.date(), "31-12-2026", "Podaj poprawną datę."],
    [z.string().trim().regex(/^\d+$/u), "abc", "Nieprawidłowy format."],
    [z.enum(["a", "b"]), "c", "Wybierz jedną z dostępnych opcji."],
    [z.enum(["a", "b"]), undefined, "Wybierz jedną z opcji."],
    [
      z.strictObject({}),
      { extra: 1 },
      "Formularz zawiera nieoczekiwane pola. Odśwież stronę i spróbuj ponownie.",
    ],
  ])("%#: reports a friendly message", (schema, input, message) => {
    expect(firstMessage(schema, input)).toBe(message);
  });

  it("formats file size limits", () => {
    const schema = z.file().max(5 * 1024 * 1024);
    const file = new File(["x".repeat(6 * 1024 * 1024)], "big.xlsx");

    expect(firstMessage(schema, file)).toBe("Plik jest za duży (maks. 5 MB).");
  });

  it("keeps messages given explicitly by a schema", () => {
    expect(firstMessage(apiKeyFormSchema, { name: "" })).toBe("Podaj nazwę");
  });

  it("validates and returns only fields editable on a self profile", () => {
    const result = memberSelfEditSchema.safeParse({
      fullName: "",
      status: "not-a-status",
      emails: [],
      roleAssignments: [{ roleDefinitionId: "" }],
      studyField: "Informatyka",
    });

    expect(result).toEqual({
      success: true,
      data: { studyField: "Informatyka" },
    });
  });

  it("covers app schemas that rely on the defaults", () => {
    expect(firstMessage(apiKeyFormSchema, { name: "a".repeat(81) })).toBe(
      "Wpisz maksymalnie 80 znaków.",
    );

    const project = projectFormSchema.safeParse({
      name: "Projekt",
      slug: "",
      status: "active",
      visibility: "internal",
      productionUrl: "zly-adres",
      leaderboardLimit: 0,
      leaderboardIncludeExternal: true,
      leaderboardIncludeBots: false,
      repositoryIds: [],
      projectRoles: [],
    });
    // react-hook-form shows the first issue of each field.
    const messages: Record<string, string> = {};
    for (const issue of project.error?.issues ?? []) {
      messages[issue.path.join(".")] ??= issue.message;
    }
    expect(messages).toMatchObject({
      slug: "To pole jest wymagane.",
      productionUrl: "Podaj poprawny adres URL, np. https://…",
      leaderboardLimit: "Wartość musi wynosić co najmniej 1.",
    });

    const member = memberFormSchema.safeParse({
      fullName: "Jan Kowalski",
      status: "active",
      emails: [{ email: "nope", kind: "login" }],
      roleAssignments: [],
    });
    expect(member.error?.issues[0]?.message).toBe(
      "Podaj poprawny adres e-mail.",
    );
  });

  it("never falls back to English", () => {
    const schemas = [
      z.string().trim().min(3),
      z.int().max(1),
      z.email(),
      z.enum(["x"]),
      z.boolean(),
      z.array(z.int()).min(2),
    ];
    for (const schema of schemas) {
      const message = firstMessage(schema, "zzzzzzz") ?? "";
      expect(message).not.toMatch(/invalid|expected|too (?:small|big)/iu);
    }
  });
});
