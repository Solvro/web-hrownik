import { describe, expect, it } from "vitest";

import {
  SELF_DISCORD_EDIT_MESSAGE,
  assertDiscordHintEditable,
} from "@/lib/members/discord-hint";

describe("assertDiscordHintEditable", () => {
  const base = { actorMemberId: "a", memberId: "a", current: "stary" };

  it("refuses changing one's own hint", () => {
    expect(() => {
      assertDiscordHintEditable({ ...base, next: "nowy" });
    }).toThrow(SELF_DISCORD_EDIT_MESSAGE);
    expect(() => {
      assertDiscordHintEditable({ ...base, next: null });
    }).toThrow(SELF_DISCORD_EDIT_MESSAGE);
  });

  it("treats spelling variants of the same name as unchanged", () => {
    for (const next of [" Stary ", "@stary", "@STARY "]) {
      expect(() => {
        assertDiscordHintEditable({ ...base, next });
      }).not.toThrow();
    }
    expect(() => {
      assertDiscordHintEditable({ ...base, current: null, next: "  " });
    }).not.toThrow();
  });

  it("allows an unchanged hint and edits of other members", () => {
    expect(() => {
      assertDiscordHintEditable({ ...base, next: "stary" });
    }).not.toThrow();
    expect(() => {
      assertDiscordHintEditable({ ...base, memberId: "b", next: "nowy" });
    }).not.toThrow();
  });
});
