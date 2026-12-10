import type { OrganizationEvent } from "@octokit/webhooks-types";
import { describe, expect, it, vi } from "vitest";

import { organizationChanges } from "@/lib/integrations/github-webhooks/organization";

vi.mock("@/lib/integrations/github-webhooks/accounts", () => ({
  isOwnOrganization: () => true,
}));

const jan = { id: 10, login: "jan", avatar_url: "https://a/jan", type: "User" };

function event(payload: unknown) {
  return payload as OrganizationEvent;
}

describe("organizationChanges", () => {
  it("turns an accepted invitation into org membership and keeps the owner role", () => {
    const [change] = organizationChanges(
      event({
        action: "member_added",
        organization: { login: "Solvro" },
        membership: { role: "admin", user: jan },
      }),
    );

    expect(change).toMatchObject({
      kind: "membership",
      account: { externalId: "10", isOwner: true, isBot: false },
      membership: {
        targetKind: "github_org",
        targetId: "Solvro",
        state: "member",
      },
    });
  });

  it("reports an invitation with its id and a seven day expiry", () => {
    const [change] = organizationChanges(
      event({
        action: "member_invited",
        organization: { login: "Solvro" },
        invitation: {
          id: 3,
          login: "jan",
          email: null,
          created_at: "2026-06-01T00:00:00Z",
        },
        user: jan,
      }),
    );

    expect(change).toMatchObject({
      kind: "membership",
      membership: {
        state: "invited",
        externalRef: "3",
        expiresAt: new Date("2026-06-08T00:00:00Z"),
      },
    });
  });

  it("removes everything of an account that left", () => {
    expect(
      organizationChanges(
        event({
          action: "member_removed",
          organization: { login: "Solvro" },
          membership: { role: "member", user: jan },
        }),
      ),
    ).toEqual([{ kind: "left", accountExternalId: "10" }]);
  });

  it("ignores events that don't change membership", () => {
    expect(
      organizationChanges(
        event({ action: "deleted", organization: { login: "Solvro" } }),
      ),
    ).toEqual([]);
  });
});
