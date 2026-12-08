import { beforeEach, describe, expect, it, vi } from "vitest";

import { grantTeamAccess, revokeTeamAccess } from "@/lib/team-sync";

const github = vi.hoisted(() => ({
  addMemberToTeam: vi.fn(),
  removeMemberFromTeam: vi.fn(),
}));
const discord = vi.hoisted(() => ({
  addGuildMemberRole: vi.fn(),
  removeGuildMemberRole: vi.fn(),
}));

vi.mock("@/lib/integrations/github", () => github);
vi.mock("@/lib/integrations/discord", () => discord);

describe("team sync", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("only touches GitHub; Discord roles follow the confirmed diff", async () => {
    const target = { githubTeamSlug: "frontend", discordRoleId: "123" };
    const member = { githubUsername: "jan", discordHandleHint: "jan#1" };

    await grantTeamAccess(target, member);
    await revokeTeamAccess(target, member);

    expect(github.addMemberToTeam).toHaveBeenCalledWith("frontend", "jan");
    expect(github.removeMemberFromTeam).toHaveBeenCalledWith("frontend", "jan");
    expect(discord.addGuildMemberRole).not.toHaveBeenCalled();
    expect(discord.removeGuildMemberRole).not.toHaveBeenCalled();
  });
});
