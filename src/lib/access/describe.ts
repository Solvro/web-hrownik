import { ACCESS_PROVIDER_LABELS, isRootTarget, targetKey } from "./catalog";
import type {
  AccessProviderKey,
  AccessTargetKind,
  AccountSnapshot,
  Discrepancy,
  DiscrepancyKind,
  MembershipState,
  OperationKind,
  OperationStatus,
  PlannedOperation,
  Precondition,
  TargetRef,
} from "./types";

/**
 * Polish, non-technical wording for access operations, discrepancies and
 * their states — shared by the diff panel, discrepancy tables and history.
 */

export interface DescribeLabels {
  /** By `targetKey`. */
  targets?: Readonly<Record<string, string>>;
  members?: Readonly<Record<string, string>>;
}

/** „serwer Discord", „rola", „zespół" … with the genitive for „z …"/„do …". */
const TARGET_NOUNS: Record<
  AccessTargetKind,
  { nominative: string; genitive: string; locative: string }
> = {
  discord_guild: {
    nominative: "serwer Discord",
    genitive: "serwera Discord",
    locative: "na serwerze Discord",
  },
  discord_role: { nominative: "rola", genitive: "roli", locative: "w roli" },
  github_org: {
    nominative: "organizacja GitHub",
    genitive: "organizacji GitHub",
    locative: "w organizacji GitHub",
  },
  github_team: {
    nominative: "zespół",
    genitive: "zespołu",
    locative: "w zespole",
  },
  github_repo: {
    nominative: "repozytorium",
    genitive: "repozytorium",
    locative: "w repozytorium",
  },
  drive: {
    nominative: "dysk współdzielony",
    genitive: "dysku współdzielonego",
    locative: "na dysku współdzielonym",
  },
};

/** „na Discordzie", „na GitHubie" … */
export const PROVIDER_LOCATIVE: Record<AccessProviderKey, string> = {
  discord: "na Discordzie",
  github: "na GitHubie",
  google_drive: "na Dysku Google",
};

export const TARGET_KIND_LABELS: Record<AccessTargetKind, string> = {
  discord_guild: "Serwer Discord",
  discord_role: "Rola Discord",
  github_org: "Organizacja GitHub",
  github_team: "Zespół GitHub",
  github_repo: "Repozytorium GitHub",
  drive: "Dysk współdzielony",
};

export const ACCESS_LEVEL_LABELS: Record<string, string> = {
  member: "członek",
  maintainer: "opiekun (maintainer)",
  pull: "odczyt",
  triage: "selekcja zgłoszeń",
  push: "zapis",
  maintain: "utrzymanie",
  admin: "administrator",
  reader: "czytelnik",
  commenter: "komentujący",
  writer: "edytor",
  fileOrganizer: "menedżer treści",
  organizer: "menedżer",
};

export function levelLabel(level: string | null): string {
  if (level === null) {
    return "brak";
  }
  return ACCESS_LEVEL_LABELS[level] ?? level;
}

export function targetLabel(
  target: TargetRef,
  labels: DescribeLabels = {},
): string {
  return labels.targets?.[targetKey(target)] ?? target.id;
}

/** „@handle"; e-mail addresses (Google accounts) are shown as they are. */
export function formatHandle(handle: string): string {
  return handle.includes("@") ? handle : `@${handle}`;
}

/** „@handle" or the display name; „konto" without either. */
export function accountName(account: AccountSnapshot | null): string {
  if (account === null) {
    return "brak konta";
  }
  if (account.handle !== null && account.handle !== "") {
    return formatHandle(account.handle);
  }
  return account.displayName ?? account.externalId;
}

function where(target: TargetRef, labels: DescribeLabels) {
  const noun = TARGET_NOUNS[target.kind];
  return `${noun.genitive} „${targetLabel(target, labels)}”`;
}

/** One sentence per operation, e.g. „Nadaj rolę „Backend"". */
export function describeOperation(
  operation: Pick<
    PlannedOperation,
    "kind" | "target" | "level" | "previousLevel" | "grantee" | "account"
  >,
  labels: DescribeLabels = {},
): string {
  const { target } = operation;
  const name = targetLabel(target, labels);
  const platform = ACCESS_PROVIDER_LABELS[target.provider];

  switch (operation.kind) {
    case "invite": {
      if (operation.account === null) {
        return target.kind === "discord_guild"
          ? `Utwórz jednorazowy link zaproszenia na serwer Discord „${name}”`
          : `Wyślij zaproszenie do ${where(target, labels)}`;
      }
      return `Zaproś do ${where(target, labels)}`;
    }
    case "cancel_invite": {
      return `Anuluj zaproszenie do ${where(target, labels)}`;
    }
    case "add": {
      if (target.kind === "discord_role") {
        return `Nadaj rolę „${name}”`;
      }
      const level =
        operation.level === null
          ? ""
          : `, poziom: ${levelLabel(operation.level)}`;
      return `Dodaj do ${where(target, labels)}${level}`;
    }
    case "remove": {
      if (target.kind === "discord_role") {
        return `Odbierz rolę „${name}”`;
      }
      return `Usuń z ${where(target, labels)}`;
    }
    case "set_level": {
      const base = `Zmień poziom ${TARGET_NOUNS[target.kind].locative} „${name}”`;
      if (operation.previousLevel === null) {
        return operation.level === null
          ? base
          : `${base} na „${levelLabel(operation.level)}”`;
      }
      return operation.level === null
        ? base
        : `${base} z „${levelLabel(operation.previousLevel)}” na „${levelLabel(operation.level)}”`;
    }
    case "remove_from_platform": {
      return isRootTarget(target)
        ? `Usuń z ${where(target, labels)}`
        : `Usuń z platformy ${platform}`;
    }
    case "set_target_permission": {
      const grantee =
        operation.grantee === null
          ? ""
          : ` dla ${where(operation.grantee, labels)}`;
      if (operation.level === null) {
        return `Odbierz dostęp do ${where(target, labels)}${grantee}`;
      }
      if (operation.previousLevel === null) {
        return `Daj dostęp do ${where(target, labels)}${grantee}: ${levelLabel(operation.level)}`;
      }
      return `Zmień dostęp do ${where(target, labels)}${grantee} z „${levelLabel(operation.previousLevel)}” na „${levelLabel(operation.level)}”`;
    }
  }
}

/** Short action labels for tables; confirmations keep the full description. */
export function operationButtonLabel(operation: PlannedOperation): string {
  const noun = TARGET_NOUNS[operation.target.kind];
  switch (operation.kind) {
    case "invite": {
      return operation.account === null &&
        operation.target.kind === "discord_guild"
        ? "Utwórz link zaproszenia"
        : `Zaproś do ${noun.genitive}`;
    }
    case "cancel_invite": {
      return "Anuluj zaproszenie";
    }
    case "add": {
      return operation.target.kind === "discord_role"
        ? "Nadaj rolę"
        : `Dodaj do ${noun.genitive}`;
    }
    case "remove": {
      return operation.target.kind === "discord_role"
        ? "Odbierz rolę"
        : `Usuń z ${noun.genitive}`;
    }
    case "remove_from_platform": {
      return isRootTarget(operation.target)
        ? `Usuń z ${noun.genitive}`
        : `Usuń z platformy ${ACCESS_PROVIDER_LABELS[operation.target.provider]}`;
    }
    case "set_level": {
      return `Zmień poziom na ${levelLabel(operation.level)}`;
    }
    case "set_target_permission": {
      if (operation.level === null) {
        return `Odbierz dostęp do ${noun.genitive}`;
      }
      return operation.previousLevel === null
        ? `Daj dostęp: ${levelLabel(operation.level)}`
        : `Zmień dostęp na ${levelLabel(operation.level)}`;
    }
  }
}

/** Taking access away; shown as a destructive line. */
export function isDestructiveOperation(
  operation: Pick<PlannedOperation, "kind" | "level" | "previousLevel">,
): boolean {
  return (
    operation.kind === "remove" ||
    operation.kind === "remove_from_platform" ||
    operation.kind === "cancel_invite" ||
    (operation.kind === "set_target_permission" && operation.level === null)
  );
}

export const OPERATION_KIND_LABELS: Record<OperationKind, string> = {
  invite: "Zaproszenie",
  cancel_invite: "Anulowanie zaproszenia",
  add: "Nadanie dostępu",
  remove: "Odebranie dostępu",
  set_level: "Zmiana poziomu",
  remove_from_platform: "Usunięcie z platformy",
  set_target_permission: "Zmiana uprawnień",
};

/** A gap in the configuration, so it's shown once, not per person. */
export const NO_ORG_RULE_MESSAGE =
  "Brak reguły członkostwa w organizacji GitHub. Dodaj ją w mapowaniach, żeby zapraszać nowe osoby.";

export function describePrecondition(
  precondition: Precondition,
  target: TargetRef,
): string {
  const platform = ACCESS_PROVIDER_LABELS[target.provider];
  switch (precondition) {
    case "missing_identity": {
      if (target.provider === "google_drive") {
        return "Nie ma adresu Google. Dodaj go w sekcji „Dostępy” na profilu tej osoby.";
      }
      return `Członek nie ma powiązanego konta ${platform}. Powiąż konto, żeby wykonać tę zmianę.`;
    }
    case "awaiting_membership": {
      return target.provider === "discord"
        ? "Najpierw konto musi dołączyć do serwera."
        : "Najpierw konto musi dołączyć do organizacji.";
    }
    case "sends_invite": {
      return "Wyślemy też zaproszenie do organizacji.";
    }
    case "no_org_rule": {
      return NO_ORG_RULE_MESSAGE;
    }
    case "target_missing": {
      return `Tego już nie ma ${PROVIDER_LOCATIVE[target.provider]}.`;
    }
    case "not_manageable": {
      return `HRownik nie ma uprawnień, żeby to zmienić ${PROVIDER_LOCATIVE[target.provider]}.`;
    }
  }
}

export const BLOCKED_UNAUTHORIZED_MESSAGE =
  "Na platformie może to zrobić tylko zarząd. Do tego czasu będzie to widoczne jako rozbieżność.";

export const OPERATION_STATUS_LABELS: Record<OperationStatus, string> = {
  pending: "W kolejce",
  running: "W trakcie",
  succeeded: "Wykonano",
  failed: "Błąd",
  skipped: "Pominięto",
  cancelled: "Anulowano",
};

export const DISCREPANCY_KIND_LABELS: Record<DiscrepancyKind, string> = {
  missing_access: "Brakujący dostęp",
  extra_access: "Nadmiarowy dostęp",
  level_mismatch: "Inny poziom dostępu",
  missing_identity: "Brak powiązanego konta",
  pending_invite: "Oczekujące zaproszenie",
  invite_failed: "Nieudane zaproszenie",
  unknown_account: "Konto spoza HRownika",
  repo_permission_mismatch: "Inne uprawnienia do repozytorium",
  direct_repo_access: "Bezpośredni dostęp do repozytorium",
};

/** Badge text of one discrepancy: the kind, or the more specific reason when known. */
export function discrepancyLabel(
  discrepancy: Pick<Discrepancy, "kind" | "details">,
): string {
  return discrepancy.kind === "missing_identity" &&
    discrepancy.details?.reason === "login_not_found"
    ? "Login nie istnieje"
    : DISCREPANCY_KIND_LABELS[discrepancy.kind];
}

/** Why a member has no linked account, when the discrepancy knows. */
export function describeMissingIdentity(
  details: Record<string, unknown> | null,
): string | null {
  const login =
    typeof details?.login === "string" &&
    details.login.replace(/^@+/u, "") !== ""
      ? details.login.replace(/^@+/u, "")
      : null;
  switch (details?.reason) {
    case "login_not_found": {
      return `Login ${login === null ? "" : `@${login} `}nie istnieje na GitHubie. Popraw go w profilu członka.`;
    }
    case "login_collision": {
      return "Ten sam login GitHub ma kilka osób. Zostaw go tylko u właściciela konta.";
    }
    default: {
      return null;
    }
  }
}

export const MEMBERSHIP_STATE_LABELS: Record<MembershipState, string> = {
  member: "Ma dostęp",
  invited: "Zaproszony",
  invite_failed: "Zaproszenie nieudane",
  collaborator: "Współpracownik",
};

/** „stan z 12 minut temu" helper: the snapshot is stale after a day. */
export const STALE_SCAN_MS = 24 * 60 * 60 * 1000;

export function isScanStale(finishedAt: Date | null, now: Date): boolean {
  return (
    finishedAt === null || now.getTime() - finishedAt.getTime() > STALE_SCAN_MS
  );
}

/** Badge of a target on the member access card. */
export type MemberAccessBadge =
  "granted" | "invited" | "missing" | "extra" | "exception";

export const MEMBER_ACCESS_BADGE_LABELS: Record<MemberAccessBadge, string> = {
  granted: "Ma dostęp",
  invited: "Zaproszony",
  missing: "Brakuje",
  extra: "Nadmiarowy",
  exception: "Wyjątek",
};

export function accessBadge(input: {
  expected: boolean;
  actual: MembershipState | null;
  hasException: boolean;
}): MemberAccessBadge {
  if (input.hasException) {
    return "exception";
  }
  if (input.actual === "invited") {
    return "invited";
  }
  const holds = input.actual === "member" || input.actual === "collaborator";
  if (input.expected) {
    return holds ? "granted" : "missing";
  }
  return holds ? "extra" : "missing";
}

/** What the executor reported for one operation of a committed change. */
export interface ExecutionSummary {
  queued: boolean;
  operations: { status: OperationStatus; inviteUrl: string | null }[];
}

/**
 * Whether the operator has to see the results: an invite link to hand
 * over, or operations that failed or were left for the background worker.
 */
export function executionsNeedAttention(
  executions: readonly ExecutionSummary[],
): boolean {
  return executions.some(
    (execution) =>
      execution.queued ||
      execution.operations.some(
        (operation) =>
          operation.inviteUrl !== null ||
          operation.status === "failed" ||
          operation.status === "pending",
      ),
  );
}

/** Whether a preview shows anything (operations or blocked ones) at all. */
export function previewHasChanges(preview: {
  providers: readonly {
    operations: readonly unknown[];
    blocked: readonly unknown[];
  }[];
}): boolean {
  return preview.providers.some(
    (provider) => provider.operations.length > 0 || provider.blocked.length > 0,
  );
}

/** Operations of a change to several people, one group per person by name. */
export function groupByMember<T>(
  items: readonly T[],
  memberIdOf: (item: T) => string | null,
  labels: DescribeLabels,
): { memberId: string | null; name: string | null; items: T[] }[] {
  const groups = new Map<string | null, T[]>();
  for (const item of items) {
    const memberId = memberIdOf(item);
    const group = groups.get(memberId);
    if (group === undefined) {
      groups.set(memberId, [item]);
    } else {
      group.push(item);
    }
  }
  return [...groups]
    .map(([memberId, grouped]) => ({
      memberId,
      name: memberId === null ? null : (labels.members?.[memberId] ?? null),
      items: grouped,
    }))
    .toSorted((first, second) =>
      (first.name ?? "").localeCompare(second.name ?? "", "pl"),
    );
}

/** Why a target is (not) delegated to a project's leaders. */
export function describeDelegation(
  status:
    | { delegated: true; projectId: string }
    | { delegated: false; reason: string },
  projectName: string | null,
): string {
  if (status.delegated) {
    return `Delegowane liderom projektu${projectName === null ? "" : ` ${projectName}`}`;
  }
  switch (status.reason) {
    case "platform": {
      return "Członkostwo na platformie zawsze zatwierdza zarząd.";
    }
    case "no_rules": {
      return "Nie ma reguł dla tego dostępu.";
    }
    case "not_project_only": {
      return "Reguły dotyczą też statusu, sekcji lub roli, więc zatwierdza zarząd.";
    }
    case "several_projects": {
      return "Reguły wskazują kilka projektów, więc zatwierdza zarząd.";
    }
    case "unknown_target": {
      return "Skan jeszcze tego nie znalazł.";
    }
    case "disabled": {
      return "Zarząd wyłączył delegowanie.";
    }
    case "elevated": {
      return "Daje uprawnienia administracyjne, więc zatwierdza zarząd.";
    }
    default: {
      return "Zatwierdza zarząd.";
    }
  }
}

export const SUBJECT_TYPE_LABELS: Record<string, string> = {
  member_status: "Status",
  section: "Sekcja",
  role_definition: "Rola",
  team: "Zespół",
  project: "Projekt",
  project_leads: "Liderzy projektu",
};

export const EXCEPTION_KIND_LABELS: Record<"keep" | "skip", string> = {
  keep: "Zostaw dostęp",
  skip: "Nie nadawaj",
};
