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

/** Null when neither the flags nor the role name say what is allowed. */
export function statedPermission(
  permissions: Partial<Record<RepoPermission, boolean>> | undefined,
  roleName: string | undefined,
): RepoPermission | null {
  const fromFlags = PERMISSION_ORDER.find(
    (level) => permissions?.[level] === true,
  );
  if (fromFlags !== undefined) {
    return fromFlags;
  }
  const normalized = normalizeRoleName(roleName);
  return isRepoPermission(normalized) ? normalized : null;
}

export function highestPermission(
  permissions: Partial<Record<RepoPermission, boolean>> | undefined,
  roleName: string | undefined,
): RepoPermission {
  return statedPermission(permissions, roleName) ?? "pull";
}
