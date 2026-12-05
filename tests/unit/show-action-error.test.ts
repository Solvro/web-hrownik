import { afterEach, describe, expect, it, vi } from "vitest";

import { showActionError } from "@/lib/show-action-error";

describe("showActionError", () => {
  afterEach(() => vi.unstubAllGlobals());

  it.each([
    new Error("Minified React error #441; visit https://react.dev/errors/441"),
    new Error(
      "An error occurred in the Server Components render. The specific message is omitted in production builds to avoid leaking sensitive details.",
    ),
    new Error(" "),
    undefined,
  ])("alerts with a friendly fallback for %s", (error) => {
    const alert = vi.fn();
    vi.stubGlobal("window", { alert });

    showActionError(error);

    expect(alert).toHaveBeenCalledExactlyOnceWith(
      "Niestety, coś poszło nie tak. Skontaktuj się z Konradem lub Kamilem.",
    );
  });

  it("keeps actionable messages", () => {
    const alert = vi.fn();
    vi.stubGlobal("window", { alert });

    showActionError(new Error("Nie znaleziono roli członka sekcji."));

    expect(alert).toHaveBeenCalledExactlyOnceWith(
      "Nie znaleziono roli członka sekcji.",
    );
  });
});
