import type { RepoPermission } from "./github-org";

const PERMISSION_ORDER: RepoPermission[] = [
  "admin",
  "maintain",
  "push",
  "triage",
  "pull",
];

/** `role_name` uses the legacy names read/write for pull/push. */
function normalizeRoleName(roleName: string | undefined): string | undefined {
  if (roleName === "read") {
    return "pull";
  }
  if (roleName === "write") {
    return "push";
  }
  return roleName;
}

function isRepoPermission(value: string | undefined): value is RepoPermission {
  return PERMISSION_ORDER.includes(value as RepoPermission);
}

export function highestPermission(
  permissions: Partial<Record<RepoPermission, boolean>> | undefined,
  roleName: string | undefined,
): RepoPermission {
  const fromFlags = PERMISSION_ORDER.find(
    (level) => permissions?.[level] === true,
  );
  if (fromFlags !== undefined) {
    return fromFlags;
  }
  const normalized = normalizeRoleName(roleName);
  return isRepoPermission(normalized) ? normalized : "pull";
}
