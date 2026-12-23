/*
 * Blocks of a Markdown file HRownik may rewrite, between
 * `<!-- name-start -->` and `<!-- name-end -->`. Everything else stays
 * byte-identical; broken markers are reported, never repaired.
 */

export interface MarkdownBlock {
  name: string;
  /** Lines separated by "\n". */
  body: string;
}

export type ReplaceResult =
  | { state: "ok"; content: string; found: string[] }
  | { state: "no_markers" }
  | { state: "invalid"; problem: string };

export function startMarker(name: string): string {
  return `<!-- ${name}-start -->`;
}

export function endMarker(name: string): string {
  return `<!-- ${name}-end -->`;
}

/** Ranges of fenced code blocks, where markers are only examples. */
function codeRanges(content: string): [number, number][] {
  const ranges: [number, number][] = [];
  let open: { fence: string; from: number } | null = null;
  let offset = 0;
  for (const line of content.split("\n")) {
    const match = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (match !== null) {
      const [opening, fence] = match;
      const rest = line.slice(opening.length);
      if (open === null) {
        open = { fence, from: offset };
      } else if (fence.startsWith(open.fence) && rest.trim() === "") {
        ranges.push([open.from, offset + line.length]);
        open = null;
      }
    }
    offset += line.length + 1;
  }
  if (open !== null) {
    ranges.push([open.from, content.length]);
  }
  return ranges;
}

function positionsOf(
  content: string,
  marker: string,
  code: readonly [number, number][],
): number[] {
  const positions: number[] = [];
  for (
    let at = content.indexOf(marker);
    at !== -1;
    at = content.indexOf(marker, at + marker.length)
  ) {
    if (!code.some(([from, to]) => at >= from && at < to)) {
      positions.push(at);
    }
  }
  return positions;
}

interface Range {
  block: MarkdownBlock;
  /** The whole block, markers included. */
  from: number;
  to: number;
  inner: [number, number];
}

/** Replaces the contents of every block of `blocks` present in the file. */
export function replaceBlocks(
  content: string,
  blocks: readonly MarkdownBlock[],
): ReplaceResult {
  const code = codeRanges(content);
  const ranges: Range[] = [];
  for (const block of blocks) {
    const start = startMarker(block.name);
    const end = endMarker(block.name);
    const starts = positionsOf(content, start, code);
    const ends = positionsOf(content, end, code);
    if (starts.length === 0 && ends.length === 0) {
      continue;
    }
    const problem =
      starts.length > 1 || ends.length > 1
        ? "występują więcej niż raz"
        : starts.length === 0
          ? "nie mają znacznika początku"
          : ends.length === 0
            ? "nie mają znacznika końca"
            : ends[0] < starts[0]
              ? "są w złej kolejności"
              : null;
    if (problem !== null) {
      return {
        state: "invalid",
        problem: `Znaczniki ${block.name} ${problem}.`,
      };
    }
    ranges.push({
      block,
      from: starts[0],
      to: ends[0] + end.length,
      inner: [starts[0] + start.length, ends[0]],
    });
  }
  if (ranges.length === 0) {
    return { state: "no_markers" };
  }

  const ordered = ranges.toSorted((first, second) => first.from - second.from);
  if (
    ordered.some(
      (range, index) => index > 0 && range.from < ordered[index - 1].to,
    )
  ) {
    return {
      state: "invalid",
      problem: "Znaczniki sekcji nachodzą na siebie.",
    };
  }

  const eol = content.includes("\r\n") ? "\r\n" : "\n";
  let result = "";
  let copied = 0;
  for (const { block, inner } of ordered) {
    const body =
      block.body === "" ? "" : `${block.body.split("\n").join(eol)}${eol}`;
    result += content.slice(copied, inner[0]) + eol + body;
    copied = inner[1];
  }
  return {
    state: "ok",
    content: result + content.slice(copied),
    found: ordered.map(({ block }) => block.name),
  };
}
