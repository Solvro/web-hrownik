import type { Discrepancy, DiscrepancyKind } from "./types";

/** Polish noun phrase in the three forms that follow a number. */
interface PluralForms {
  one: string;
  few: string;
  many: string;
}

const pluralRules = new Intl.PluralRules("pl-PL");

/** „1 osoba", „2 osoby", „5 osób": the count followed by the matching form. */
export function pluralPl(count: number, forms: PluralForms): string {
  const category = pluralRules.select(count);
  const form =
    category === "one"
      ? forms.one
      : category === "few"
        ? forms.few
        : forms.many;
  return `${count} ${form}`;
}

export interface DashboardAccessGroup {
  /** Ready to show, with the count, e.g. „2 osoby bez powiązanego konta". */
  label: string;
  count: number;
}

type BucketKey =
  | "login_not_found"
  | "no_account"
  | "missing"
  | "extra"
  | "level"
  | "unknown"
  | "pending";

const BUCKET_FORMS: Record<BucketKey, PluralForms> = {
  login_not_found: {
    one: "login nie istnieje",
    few: "loginy nie istnieją",
    many: "loginów nie istnieje",
  },
  no_account: {
    one: "osoba bez powiązanego konta",
    few: "osoby bez powiązanego konta",
    many: "osób bez powiązanego konta",
  },
  missing: {
    one: "brakujący dostęp",
    few: "brakujące dostępy",
    many: "brakujących dostępów",
  },
  extra: {
    one: "nadmiarowy dostęp",
    few: "nadmiarowe dostępy",
    many: "nadmiarowych dostępów",
  },
  level: {
    one: "zły poziom uprawnień",
    few: "złe poziomy uprawnień",
    many: "złych poziomów uprawnień",
  },
  unknown: {
    one: "konto spoza HRownika",
    few: "konta spoza HRownika",
    many: "kont spoza HRownika",
  },
  pending: {
    one: "zaproszenie czeka",
    few: "zaproszenia czekają",
    many: "zaproszeń czeka",
  },
};

const KIND_BUCKETS: Record<
  Exclude<DiscrepancyKind, "missing_identity">,
  BucketKey
> = {
  missing_access: "missing",
  invite_failed: "missing",
  extra_access: "extra",
  direct_repo_access: "extra",
  level_mismatch: "level",
  repo_permission_mismatch: "level",
  unknown_account: "unknown",
  pending_invite: "pending",
};

function bucketOf(discrepancy: Discrepancy): BucketKey {
  if (discrepancy.kind === "missing_identity") {
    return discrepancy.details?.reason === "login_not_found"
      ? "login_not_found"
      : "no_account";
  }
  return KIND_BUCKETS[discrepancy.kind];
}

/** Friendly buckets of one platform's discrepancies, largest first. */
export function groupDashboardDiscrepancies(
  discrepancies: readonly Discrepancy[],
): DashboardAccessGroup[] {
  const counts = new Map<BucketKey, number>();
  for (const discrepancy of discrepancies) {
    const bucket = bucketOf(discrepancy);
    counts.set(bucket, (counts.get(bucket) ?? 0) + 1);
  }
  return [...counts]
    .map(([bucket, count]) => ({
      label: pluralPl(count, BUCKET_FORMS[bucket]),
      count,
    }))
    .toSorted((a, b) => b.count - a.count);
}
