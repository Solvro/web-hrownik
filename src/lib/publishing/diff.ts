/** One line of a unified diff; `skip` stands for unchanged lines left out. */
export interface DiffLine {
  type: "same" | "added" | "removed" | "skip";
  text: string;
}

const CONTEXT = 2;

/** Longest-common-subsequence line diff of the part that differs. */
function changedPart(before: string[], after: string[]): DiffLine[] {
  const rows = before.length;
  const columns = after.length;
  const common = Array.from({ length: rows + 1 }, () =>
    Array.from({ length: columns + 1 }, () => 0),
  );
  for (let row = rows - 1; row >= 0; row--) {
    for (let column = columns - 1; column >= 0; column--) {
      common[row][column] =
        before[row] === after[column]
          ? common[row + 1][column + 1] + 1
          : Math.max(common[row + 1][column], common[row][column + 1]);
    }
  }
  const lines: DiffLine[] = [];
  let row = 0;
  let column = 0;
  while (row < rows || column < columns) {
    if (row < rows && column < columns && before[row] === after[column]) {
      lines.push({ type: "same", text: before[row] });
      row++;
      column++;
    } else if (
      row < rows &&
      (column === columns || common[row + 1][column] >= common[row][column + 1])
    ) {
      lines.push({ type: "removed", text: before[row] });
      row++;
    } else {
      lines.push({ type: "added", text: after[column] });
      column++;
    }
  }
  return lines;
}

export function diffLines(before: string, after: string): DiffLine[] {
  const old = before.split(/\r?\n/);
  const next = after.split(/\r?\n/);
  let head = 0;
  while (head < old.length && head < next.length && old[head] === next[head]) {
    head++;
  }
  let tail = 0;
  while (
    tail < old.length - head &&
    tail < next.length - head &&
    old[old.length - 1 - tail] === next[next.length - 1 - tail]
  ) {
    tail++;
  }
  const same = (text: string): DiffLine => ({ type: "same", text });
  const all = [
    ...old.slice(0, head).map((text) => same(text)),
    ...changedPart(
      old.slice(head, old.length - tail),
      next.slice(head, next.length - tail),
    ),
    ...old.slice(old.length - tail).map((text) => same(text)),
  ];

  const near = all.map((_, index) =>
    all
      .slice(Math.max(0, index - CONTEXT), index + CONTEXT + 1)
      .some(({ type }) => type !== "same"),
  );
  return all.flatMap((line, index) => {
    if (near[index]) {
      return [line];
    }
    return index === 0 || near[index - 1]
      ? [{ type: "skip" as const, text: "" }]
      : [];
  });
}
