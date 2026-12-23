import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { MarkdownContent } from "@/components/knowledge/markdown-content";
import { articleSlugBase, tagSlug } from "@/lib/knowledge/text";
import { knowledgeArticleSchema } from "@/lib/schemas/knowledge";

const render = (content: string) =>
  renderToStaticMarkup(createElement(MarkdownContent, { content }));

describe("rendering article content", () => {
  it("never emits raw HTML", () => {
    const html = render(
      '<script>alert(1)</script>\n\n<img src=x onerror="alert(1)">\n\n<iframe src="https://example.com"></iframe>',
    );
    expect(html).not.toMatch(/<(script|img|iframe)/);
  });

  it.each([
    "[x](javascript:alert(1))",
    "[x](JaVaScRiPt:alert(1))",
    "[x](data:text/html;base64,PHNjcmlwdD4=)",
    "![x](javascript:alert(1))",
    "<javascript:alert(1)>",
  ])("drops the unsafe address in %s", (content) => {
    expect(render(content)).not.toMatch(/(href|src)="(javascript|data):/i);
  });

  it("opens outside links in a new tab without access to this one", () => {
    for (const url of ["https://example.com", "//example.com"]) {
      expect(render(`[x](${url})`)).toContain(
        'target="_blank" rel="noopener noreferrer"',
      );
    }
    expect(render("[x](/projects)")).not.toContain("target=");
  });

  it("renders GitHub tables", () => {
    expect(render("| a |\n| - |\n| b |")).toContain("<table");
  });
});

describe("article text rules", () => {
  it("builds addresses from Polish titles", () => {
    expect(articleSlugBase("  Łączenie: sekcji & ról  ")).toBe(
      "laczenie-sekcji-rol",
    );
    expect(articleSlugBase("!!!")).toBe("artykul");
  });

  it("treats differently written tags as one", () => {
    expect(tagSlug("Social Media")).toBe(tagSlug("social-media"));
    expect(tagSlug("C++")).not.toBe(tagSlug("C#"));
  });

  it("requires a project only for project visibility", () => {
    const base = { title: "Ab", content: "x", projectId: "", tags: "" };
    expect(
      knowledgeArticleSchema.safeParse({ ...base, visibility: "project" })
        .success,
    ).toBe(false);
    expect(
      knowledgeArticleSchema.safeParse({ ...base, visibility: "board" })
        .success,
    ).toBe(true);
  });
});
