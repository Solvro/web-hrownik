export const budgetEntryTypes = ["income", "expense"] as const;
export type BudgetEntryType = (typeof budgetEntryTypes)[number];

export const budgetEntryStatuses = [
  "planned",
  "approved",
  "incurred",
  "settled",
  "rejected",
] as const;
export type BudgetEntryStatus = (typeof budgetEntryStatuses)[number];

export const entryTypeLabels: Record<BudgetEntryType, string> = {
  income: "Wpływ",
  expense: "Wydatek",
};

export const entryStatusLabels: Record<BudgetEntryStatus, string> = {
  planned: "Planowana",
  approved: "Zaakceptowana",
  incurred: "Poniesiona",
  settled: "Rozliczona",
  rejected: "Odrzucona",
};

/** Who is acting on an entry: the finance team, or a lead of its project. */
export interface EntryAccess {
  finance: boolean;
  lead: boolean;
}

export interface EntryRights {
  canEdit: boolean;
  canDelete: boolean;
  /** Only the actual amount, date and document may change; the entry becomes incurred. */
  actualsOnly: boolean;
  /** Statuses the actor may save the entry with. */
  statuses: BudgetEntryStatus[];
}

const none: EntryRights = {
  canEdit: false,
  canDelete: false,
  actualsOnly: false,
  statuses: [],
};

/**
 * Finance (`finances:write`) decides everything. A project lead proposes:
 * they set planned and incurred, and once an entry is approved, settled or
 * rejected it is out of their hands, apart from reporting what was actually
 * spent on an approved one.
 */
export function entryRights(
  access: EntryAccess,
  status: BudgetEntryStatus,
  /** Whether finance has approved the entry (`approved_at`), also once it is incurred. */
  approved = false,
): EntryRights {
  if (access.finance) {
    return {
      canEdit: true,
      canDelete: true,
      actualsOnly: false,
      statuses: [...budgetEntryStatuses],
    };
  }
  if (!access.lead) {
    return none;
  }
  // An approved plan can't be rewritten by changing it back and forth.
  const approvedByFinance =
    status === "approved" || (approved && status === "incurred");
  if (!approvedByFinance && (status === "planned" || status === "incurred")) {
    return {
      canEdit: true,
      canDelete: true,
      actualsOnly: false,
      statuses: ["planned", "incurred"],
    };
  }
  if (approvedByFinance) {
    return {
      canEdit: true,
      canDelete: false,
      actualsOnly: true,
      statuses: ["incurred"],
    };
  }
  return none;
}

/** Statuses a new entry may start with. */
export function creatableStatuses(access: EntryAccess): BudgetEntryStatus[] {
  if (access.finance) {
    return [...budgetEntryStatuses];
  }
  return access.lead ? ["planned", "incurred"] : [];
}

export const statusExplanation =
  "Kierownik projektu może zapisać pozycję jako planowaną albo poniesioną. Zaakceptować, rozliczyć lub odrzucić ją może tylko zarząd albo osoba od finansów. Zaakceptowanej pozycji kierownik może już tylko dopisać rzeczywistą kwotę, datę i dokument.";

/**
 * What `approved_at` becomes when finance saves an entry with `status`:
 * approving (or settling straight away) sets it, planning or rejecting clears
 * it, and marking it incurred leaves it as it was.
 */
export function nextApprovedAt(
  status: BudgetEntryStatus,
  current: Date | null,
  now: Date,
): Date | null {
  if (status === "approved" || status === "settled") {
    return current ?? now;
  }
  return status === "incurred" ? current : null;
}

/** Planned, approved and rejected entries need a plan; incurred and settled ones the real amount and day. */
export function statusNeedsActuals(status: BudgetEntryStatus): boolean {
  return status === "incurred" || status === "settled";
}

/** The year an entry counts to: the day it happened, else the planned day. */
export function entryYear(entry: {
  occurredAt: string | null;
  plannedAt: string | null;
}): number | null {
  const day = entry.occurredAt ?? entry.plannedAt;
  return day === null ? null : Number(day.slice(0, 4));
}
