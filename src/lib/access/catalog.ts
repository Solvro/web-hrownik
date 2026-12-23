import type {
  AccessProviderKey,
  AccessTargetKind,
  PlannedOperation,
  TargetRef,
} from "./types";

export const DISCORD_SNOWFLAKE = /^\d{17,20}$/;

export const ACCESS_PROVIDER_LABELS: Record<AccessProviderKey, string> = {
  discord: "Discord",
  github: "GitHub",
  google_drive: "Dysk Google",
};

export const TARGET_KIND_PROVIDER: Record<AccessTargetKind, AccessProviderKey> =
  {
    discord_guild: "discord",
    discord_role: "discord",
    github_org: "github",
    github_team: "github",
    github_repo: "github",
    drive: "google_drive",
  };

/**
 * The platform itself: being in it is a precondition for everything else,
 * and an exception on it covers every target of the platform. Google Drive
 * has none: shared drives are independent of each other.
 */
export const ROOT_TARGET_KIND: Partial<
  Record<AccessProviderKey, AccessTargetKind>
> = {
  discord: "discord_guild",
  github: "github_org",
};

/**
 * Access levels per target kind, lowest first. Kinds without levels are
 * all-or-nothing. When several rules grant one target, the highest wins.
 */
export const ACCESS_LEVELS: Partial<
  Record<AccessTargetKind, readonly string[]>
> = {
  github_team: ["member", "maintainer"],
  github_repo: ["pull", "triage", "push", "maintain", "admin"],
  drive: ["reader", "commenter", "writer", "fileOrganizer", "organizer"],
};

/**
 * Levels a rule may grant. HRownik never hands out `admin` on a repository,
 * although scans can observe it.
 */
export const ASSIGNABLE_LEVELS: Partial<
  Record<AccessTargetKind, readonly string[]>
> = {
  ...ACCESS_LEVELS,
  github_repo: ["pull", "triage", "push", "maintain"],
};

export function isRootTarget(target: Pick<TargetRef, "provider" | "kind">) {
  return ROOT_TARGET_KIND[target.provider] === target.kind;
}

/** Locale-independent ordering, so plans and fingerprints are deterministic. */
export function compareText(a: string, b: string): number {
  if (a === b) {
    return 0;
  }
  return a < b ? -1 : 1;
}

export function targetKey(target: TargetRef): string {
  return `${target.provider}:${target.kind}:${target.id}`;
}

/** Why HRownik can no longer apply rules pointing at a catalogued target. */
export function targetProblem(target: {
  kind: AccessTargetKind;
  deleted: boolean;
  manageable: boolean;
}): "deleted" | "not_manageable" | null {
  if (target.deleted) {
    return "deleted";
  }
  return (target.kind === "discord_role" || target.kind === "drive") &&
    !target.manageable
    ? "not_manageable"
    : null;
}

/** Whether a rule may grant `level` on targets of `kind`. */
export function isAssignableLevel(
  kind: AccessTargetKind,
  level: string | null,
): boolean {
  const levels = ASSIGNABLE_LEVELS[kind];
  if (levels === undefined) {
    return level === null;
  }
  return level !== null && levels.includes(level);
}

/** The higher of two levels of the same target kind. */
export function maxLevel(
  kind: AccessTargetKind,
  a: string | null,
  b: string | null,
): string | null {
  const levels = ACCESS_LEVELS[kind];
  if (levels === undefined || a === null) {
    return a ?? b;
  }
  if (b === null) {
    return a;
  }
  return levels.indexOf(b) > levels.indexOf(a) ? b : a;
}

export interface OperationIdentityKey {
  kind: PlannedOperation["kind"];
  target: TargetRef;
  /** external_account.id, or null for an invite without a linked account. */
  accountId: string | null;
  memberId: string | null;
  level: string | null;
  grantee: TargetRef | null;
}

/** Identity of an operation regardless of how it is justified or gated. */
export function operationKey(identity: OperationIdentityKey): string {
  return [
    identity.kind,
    targetKey(identity.target),
    identity.accountId ?? "-",
    identity.memberId ?? "-",
    identity.level ?? "-",
    identity.grantee === null ? "-" : targetKey(identity.grantee),
  ].join("|");
}

export function keyOfOperation(operation: PlannedOperation): string {
  return operationKey({
    ...operation,
    accountId: operation.account?.accountId ?? null,
  });
}
