import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { ListFilters } from "@/components/list-filters";

describe("list controls", () => {
  it("places sort and page size immediately after search, regardless of filter declaration order", () => {
    const html = renderToStaticMarkup(
      createElement(
        ListFilters,
        {
          query: "",
          onQueryChange: vi.fn(),
          queryPlaceholder: "Szukaj osób",
          selects: [
            {
              value: "all",
              onValueChange: vi.fn(),
              placeholder: "Sekcja",
              options: [{ value: "all", label: "Wszystkie" }],
            },
            {
              value: "name",
              onValueChange: vi.fn(),
              placeholder: "Sortowanie",
              kind: "sort",
              options: [{ value: "name", label: "Nazwa" }],
            },
          ],
          pageSizeControl: createElement("button", {
            "aria-label": "Na stronę",
          }),
        },
        createElement("button", { "aria-label": "Dodatkowe filtry" }),
      ),
    );
    const positions = [
      "Szukaj osób",
      'aria-label="Sortowanie"',
      'aria-label="Na stronę"',
      'aria-label="Sekcja"',
      'aria-label="Dodatkowe filtry"',
    ].map((label) => html.indexOf(label));
    expect(positions.every((position) => position >= 0)).toBe(true);
    expect(positions).toEqual(positions.toSorted((a, b) => a - b));
  });
});
