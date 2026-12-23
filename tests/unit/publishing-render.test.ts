import { describe, expect, it } from "vitest";

import { replaceBlocks } from "@/lib/publishing/markers";
import {
  escapeText,
  renderProjectsSection,
  renderTeamSection,
} from "@/lib/publishing/render";
import type { SectionPerson } from "@/lib/publishing/render";

function person(values: Partial<SectionPerson>): SectionPerson {
  return {
    memberId: "member",
    fullName: "Jan Kowalski",
    consent: true,
    login: null,
    roles: [],
    ...values,
  };
}

describe("renderTeamSection", () => {
  it("names only consenting people; others appear as their login or not at all", () => {
    const body = renderTeamSection({
      completed: false,
      teams: [
        {
          name: "Frontend",
          members: [
            person({ login: "jk", roles: ["Tech Lead"] }),
            person({
              fullName: "Tajna Osoba",
              consent: false,
              login: "tajny",
              roles: ["rola-ukryta"],
            }),
            person({ fullName: "Bez Konta", consent: false }),
          ],
        },
        { name: "Pusty", members: [person({ consent: false })] },
      ],
    });

    expect(body).toContain(
      "- [Jan Kowalski](https://github.com/jk) — Tech Lead\n- [tajny](https://github.com/tajny)",
    );
    for (const hidden of [
      "Tajna",
      "Bez Konta",
      "rola-ukryta",
      "Pusty",
      "zakończony",
    ]) {
      expect(body).not.toContain(hidden);
    }
  });

  it("notes a finished project", () => {
    expect(renderTeamSection({ completed: true, teams: [] })).toContain(
      "_Projekt zakończony._",
    );
  });
});

describe("escaping", () => {
  it("leaves ordinary names alone", () => {
    expect(escapeText("Zażółć Gęślą-Jaźń (Ola) O'Neil")).toBe(
      "Zażółć Gęślą-Jaźń (Ola) O'Neil",
    );
  });

  it.each([
    ["<img src=x onerror=alert(1)>", "<img"],
    ["[klik](https://evil.example)", "[klik]("],
    ["![x](https://evil.example/x.png)", "![x]("],
    ["**a** `b` | c", "**a**"],
    ["@Solvro", "@Solvro"],
    ["www.evil.example http://evil.example", "www."],
    ["a\n\n# Nagłówek", "\n"],
    ["x\u202Egnp.exe", "\u202E"],
  ])("neutralises %s", (input, forbidden) => {
    expect(escapeText(input)).not.toContain(forbidden);
  });

  it("can't be used to close the section", () => {
    const end = "<!-- hrownik-team-section-end -->";
    const body = renderTeamSection({
      completed: false,
      teams: [{ name: end, members: [person({ fullName: end })] }],
    });
    expect(body).not.toContain(end);
    const once = replaceBlocks(`<!-- hrownik-team-section-start -->\n${end}`, [
      { name: "hrownik-team-section", body },
    ]);
    expect(once.state).toBe("ok");
  });

  it("links only web addresses and can't break out of the link", () => {
    const body = renderProjectsSection([
      { name: "A", url: "javascript:alert(1)", completed: false },
      { name: "B", url: "https://b.example/a)b(c", completed: true },
    ]);
    expect(body).toContain("- A\n");
    expect(body).not.toContain("javascript");
    expect(body).toContain("- [B](https://b.example/a%29b%28c) (zakończony)");
  });
});
