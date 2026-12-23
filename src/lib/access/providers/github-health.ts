import type { InstallationHealth } from "@/lib/integrations/github-org";

import type { ProviderHealth, ProviderHealthCheck } from "./types";

type Level = "read" | "write" | "admin";

const LEVEL_RANK: Record<Level, number> = { read: 1, write: 2, admin: 3 };

/** Events HRownik reacts to; without them the snapshot only refreshes on scans. */
const WANTED_EVENTS = [
  "organization",
  "membership",
  "team",
  "member",
  "repository",
] as const;

function has(
  health: InstallationHealth,
  permission: string,
  minimum: Level,
): boolean {
  const granted = health.permissions[permission];
  return granted !== undefined && LEVEL_RANK[granted] >= LEVEL_RANK[minimum];
}

function check(
  key: string,
  label: string,
  missing: string[],
): ProviderHealthCheck {
  return {
    key,
    label,
    ok: missing.length === 0,
    ...(missing.length === 0
      ? {}
      : {
          detail: `Brakuje uprawnień aplikacji GitHub: ${missing.join(", ")}.`,
        }),
  };
}

function missingPermissions(
  health: InstallationHealth,
  required: readonly (readonly [string, Level, string])[],
): string[] {
  return required
    .filter((entry) => !has(health, entry[0], entry[1]))
    .map((entry) => entry[2]);
}

/** Whether the app can change org and team membership. */
export function canManageMembers(health: InstallationHealth): boolean {
  return has(health, "members", "write");
}

/**
 * Capabilities derived from the installation: separate checks so the UI can
 * name the exact permission to grant and switch off only what depends on it.
 */
export function buildGithubHealth(health: InstallationHealth): ProviderHealth {
  const warnings: string[] = [];
  const installation: ProviderHealthCheck = {
    key: "installation",
    label: "Instalacja aplikacji GitHub",
    ok: health.suspendedAt === null,
    ...(health.suspendedAt === null
      ? {}
      : {
          detail: `Instalacja jest zawieszona od ${health.suspendedAt.toLocaleDateString("pl-PL")}.`,
        }),
  };
  const checks = [
    installation,
    check(
      "scan",
      "Odczyt członków i zespołów organizacji",
      missingPermissions(health, [["members", "read", "Members (odczyt)"]]),
    ),
    check(
      "members_write",
      "Zaproszenia, usuwanie z organizacji i zespoły",
      missingPermissions(health, [["members", "write", "Members (zapis)"]]),
    ),
    check(
      "repository_permissions",
      "Uprawnienia zespołów i tworzenie repozytoriów",
      missingPermissions(health, [
        ["administration", "write", "Administration (zapis)"],
      ]),
    ),
    check(
      "activity",
      "Aktywność w repozytoriach",
      missingPermissions(health, [
        ["contents", "read", "Contents (odczyt)"],
        ["issues", "read", "Issues (odczyt)"],
        ["pull_requests", "read", "Pull requests (odczyt)"],
        ["metadata", "read", "Metadata (odczyt)"],
      ]),
    ),
    check(
      "publishing",
      "Publikowanie zespołu w README repozytoriów",
      missingPermissions(health, [
        ["contents", "write", "Contents (zapis)"],
        ["pull_requests", "write", "Pull requests (zapis)"],
      ]),
    ),
  ];

  if (health.repositorySelection === "selected") {
    warnings.push(
      "Aplikacja ma dostęp tylko do wybranych repozytoriów. HRownik nie widzi pozostałych repozytoriów organizacji.",
    );
  }
  const missingEvents = WANTED_EVENTS.filter(
    (event) => !health.events.includes(event),
  );
  if (missingEvents.length > 0) {
    warnings.push(
      `Aplikacja nie dostaje powiadomień o zdarzeniach: ${missingEvents.join(", ")}. Stan GitHuba odświeża się wtedy tylko podczas skanu.`,
    );
  }

  let status: ProviderHealth["status"] = "ok";
  if (health.suspendedAt !== null || !checks[1].ok) {
    status = "error";
  } else if (checks.some(({ ok }) => !ok) || warnings.length > 0) {
    status = "degraded";
  }
  return { status, checks, warnings };
}
