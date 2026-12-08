import { beforeEach, describe, expect, it, vi } from "vitest";

import { GET } from "@/app/api/members/github-validation/route";
import { getCurrentMember } from "@/lib/current-member";

import { createMemberWithoutGrants, getAdminMemberId } from "./helpers";

vi.mock("@/lib/current-member", () => ({
  getCurrentMember: vi.fn(),
}));

vi.mock("@/lib/integrations/github", () => ({
  isGithubConfigured: () => true,
  getGithubUserProfile: vi.fn().mockResolvedValue({}),
}));

vi.mock("@/lib/access/providers/github-warnings", () => ({
  loadGithubMemberWarnings: vi.fn().mockResolvedValue({
    m1: ["Zaproszenie do organizacji nie powiodło się"],
  }),
}));

function actAs(id: string) {
  vi.mocked(getCurrentMember).mockResolvedValue({ id } as Awaited<
    ReturnType<typeof getCurrentMember>
  >);
}

describe("gET /api/members/github-validation", () => {
  beforeEach(() => {
    vi.mocked(getCurrentMember).mockResolvedValue(null);
  });

  it("rejects anonymous callers", async () => {
    const response = await GET();
    expect(response.status).toBe(401);
  });

  it("hides warnings from viewers without integrations:read", async () => {
    actAs(await createMemberWithoutGrants());
    const response = await GET();
    const body = (await response.json()) as { warnings: unknown };
    expect(body.warnings).toEqual({});
  });

  it("shows warnings to viewers with integrations:read", async () => {
    actAs(await getAdminMemberId());
    const response = await GET();
    const body = (await response.json()) as { warnings: unknown };
    expect(body.warnings).toEqual({
      m1: ["Zaproszenie do organizacji nie powiodło się"],
    });
  });
});
