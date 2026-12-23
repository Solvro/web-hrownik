import { describe, expect, it } from "vitest";

import {
  buildGithubHealth,
  canManageMembers,
} from "@/lib/access/providers/github-health";
import type { InstallationHealth } from "@/lib/integrations/github-org";

const FULL: InstallationHealth = {
  installationId: 1,
  permissions: {
    members: "write",
    administration: "write",
    contents: "write",
    issues: "read",
    pull_requests: "write",
    metadata: "read",
  },
  repositorySelection: "all",
  events: ["organization", "membership", "team", "member", "repository"],
  suspendedAt: null,
};

function check(health: ReturnType<typeof buildGithubHealth>, key: string) {
  const found = health.checks.find((entry) => entry.key === key);
  if (found === undefined) {
    throw new Error(key);
  }
  return found;
}

describe("buildGithubHealth", () => {
  it("is ok with every permission", () => {
    expect(buildGithubHealth(FULL)).toMatchObject({
      status: "ok",
      warnings: [],
    });
    expect(buildGithubHealth(FULL).checks.every(({ ok }) => ok)).toBe(true);
  });

  it("names the missing permission per capability", () => {
    const health = buildGithubHealth({
      ...FULL,
      permissions: { members: "read", metadata: "read", contents: "read" },
    });

    expect(health.status).toBe("degraded");
    expect(check(health, "scan").ok).toBe(true);
    expect(check(health, "members_write").detail).toContain("Members (zapis)");
    expect(check(health, "repository_permissions").detail).toContain(
      "Administration (zapis)",
    );
    expect(check(health, "activity").detail).toBe(
      "Brakuje uprawnień aplikacji GitHub: Issues (odczyt), Pull requests (odczyt).",
    );
  });

  it("is an error without read access to members", () => {
    expect(buildGithubHealth({ ...FULL, permissions: {} }).status).toBe(
      "error",
    );
  });

  it("warns when only selected repositories are visible", () => {
    const health = buildGithubHealth({
      ...FULL,
      repositorySelection: "selected",
    });

    expect(health.status).toBe("degraded");
    expect(health.warnings).toEqual([
      expect.stringContaining("wybranych repozytoriów"),
    ]);
  });

  it("reports a suspended installation as an error", () => {
    const health = buildGithubHealth({
      ...FULL,
      suspendedAt: new Date("2026-05-01T00:00:00Z"),
    });

    expect(health.status).toBe("error");
    expect(check(health, "installation").ok).toBe(false);
  });

  it("warns about webhook events that aren't subscribed", () => {
    const health = buildGithubHealth({ ...FULL, events: ["organization"] });

    expect(health.warnings[0]).toContain(
      "membership, team, member, repository",
    );
  });

  it("knows whether membership can be changed", () => {
    expect(canManageMembers(FULL)).toBe(true);
    expect(
      canManageMembers({ ...FULL, permissions: { members: "read" } }),
    ).toBe(false);
  });
});
