import { describe, expect, it } from "vitest";

import { diffLines } from "@/lib/publishing/diff";
import { replaceBlocks } from "@/lib/publishing/markers";

const START = "<!-- hrownik-team-section-start -->";
const END = "<!-- hrownik-team-section-end -->";

function replace(content: string, body = "nowe\nlinie") {
  return replaceBlocks(content, [{ name: "hrownik-team-section", body }]);
}

describe("replaceBlocks", () => {
  it("replaces only what is between the markers", () => {
    const before = `# Tytuł  \n\t${START}\nstare\n${END}\n\nStopka bez nowej linii`;
    expect(replace(before)).toEqual({
      state: "ok",
      found: ["hrownik-team-section"],
      content: `# Tytuł  \n\t${START}\nnowe\nlinie\n${END}\n\nStopka bez nowej linii`,
    });
  });

  it("keeps CRLF line endings and a byte order mark", () => {
    const result = replace(`\uFEFFA\r\n${START}\r\n${END}\r\nB\r\n`);
    expect(result).toMatchObject({
      content: `\uFEFFA\r\n${START}\r\nnowe\r\nlinie\r\n${END}\r\nB\r\n`,
    });
  });

  it("is stable when applied again", () => {
    const first = replace(`${START}${END}`);
    const content = first.state === "ok" ? first.content : "";
    expect(replace(content)).toMatchObject({ content });
  });

  it("reports a file without markers", () => {
    expect(replace("# Nic tu nie ma")).toEqual({ state: "no_markers" });
  });

  it.each([
    ["missing end", `${START}\nx`, "końca"],
    ["missing start", `x\n${END}`, "początku"],
    ["duplicated", `${START}\n${END}\n${START}\n${END}`, "więcej niż raz"],
    ["reversed", `${END}\n${START}`, "złej kolejności"],
  ])("refuses %s markers", (_, content, problem) => {
    const result = replace(content);
    expect(result.state).toBe("invalid");
    expect(result).toHaveProperty("problem", expect.stringContaining(problem));
  });

  it("ignores markers shown as an example in a code block", () => {
    const example = `\`\`\`md\n${START}\n${END}\n\`\`\`\n`;
    expect(replace(example)).toEqual({ state: "no_markers" });
    expect(replace(`${example}${START}\n${END}`)).toMatchObject({
      content: `${example}${START}\nnowe\nlinie\n${END}`,
    });
  });

  it("handles several blocks and refuses overlapping ones", () => {
    const blocks = [
      { name: "a", body: "1" },
      { name: "b", body: "2" },
    ];
    expect(
      replaceBlocks(
        "<!-- b-start --><!-- b-end -->|<!-- a-start --><!-- a-end -->",
        blocks,
      ),
    ).toMatchObject({
      content:
        "<!-- b-start -->\n2\n<!-- b-end -->|<!-- a-start -->\n1\n<!-- a-end -->",
    });
    expect(
      replaceBlocks(
        "<!-- a-start --><!-- b-start --><!-- a-end --><!-- b-end -->",
        blocks,
      ),
    ).toMatchObject({ state: "invalid" });
  });
});

describe("diffLines", () => {
  it("shows changed lines with a little context", () => {
    expect(diffLines("1\n2\n3\n4\n5\n6", "1\n2\n3\n4\nx\n6")).toEqual([
      { type: "skip", text: "" },
      { type: "same", text: "3" },
      { type: "same", text: "4" },
      { type: "removed", text: "5" },
      { type: "added", text: "x" },
      { type: "same", text: "6" },
    ]);
  });
});
