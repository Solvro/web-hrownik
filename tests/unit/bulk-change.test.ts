import { describe, expect, it } from "vitest";

import { groupByMember } from "@/lib/access/describe";
import { higherBulkMembersDenied } from "@/lib/roles/messages";

describe("changes of several people", () => {
  it("groups operations by person, ordered by name", () => {
    const groups = groupByMember(
      [
        { memberId: "z", target: 1 },
        { memberId: "l", target: 2 },
        { memberId: "z", target: 3 },
      ],
      ({ memberId }) => memberId,
      { members: { z: "Zofia", l: "Łukasz" } },
    );
    expect(
      groups.map(({ name, items }) => [name, items.map((item) => item.target)]),
    ).toEqual([
      ["Łukasz", [2]],
      ["Zofia", [1, 3]],
    ]);
  });

  it("names only a few of the people who block a change", () => {
    expect(higherBulkMembersDenied(["A", "B", "C", "D", "E"])).toContain(
      "A, B, C i jeszcze 2.",
    );
  });
});
