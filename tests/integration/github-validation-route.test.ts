import { beforeEach, describe, expect, it, vi } from "vitest";

import { GET } from "@/app/api/members/github-validation/route";

import { createMemberWithoutGrants, getAdminMemberId } from "./helpers";

let actingMemberId: string | null = null;

vi.mock("@/lib/current-member", () => ({
  getCurrentMember: async () =>
    actingMemberId === null ? null : { id: actingMemberId },
}));

vi.mock("@/lib/integrations/github", () => ({
  isGithubConfigured: () => true,
  getGithubUserProfile: vi.fn(async () => ({})),
}));

vi.mock("@/lib/access/providers/github-warnings", () => ({
  loadGithubMemberWarnings: vi.fn(async () => ({
    m1: ["Zaproszenie do organizacji nie powiodło się"],
  })),
}));

describe("GET /api/members/github-validation", () => {
  beforeEach(() => {
    actingMemberId = null;
  });

  it("rejects anonymous callers", async () => {
    const response = await GET();
    expect(response.status).toBe(401);
  });

  it("hides warnings from viewers without integrations:read", async () => {
    actingMemberId = await createMemberWithoutGrants();
    const body = (await (await GET()).json()) as { warnings: unknown };
    expect(body.warnings).toEqual({});
  });

  it("shows warnings to viewers with integrations:read", async () => {
    actingMemberId = await getAdminMemberId();
    const body = (await (await GET()).json()) as { warnings: unknown };
    expect(body.warnings).toEqual({
      m1: ["Zaproszenie do organizacji nie powiodło się"],
    });
  });
});
