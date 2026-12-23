"use client";
import { Check, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";

import { KeepRepoPermissionDialog } from "@/components/access/keep-repo-permission-dialog";
import { OperationIcon } from "@/components/access/operation-icon";
import { GitHubRepoLink } from "@/components/github-repo-link";
import { UseProposedAddressButton } from "@/components/google-drive/google-address";
import { ListFilters } from "@/components/list-filters";
import { ListPagination } from "@/components/list-pagination";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useListPagination } from "@/hooks/use-list-pagination";
import type { DescribeLabels } from "@/lib/access/describe";
import {
  DISCREPANCY_KIND_LABELS,
  MEMBERSHIP_STATE_LABELS,
  NO_ORG_RULE_MESSAGE,
  accountName,
  describeMissingIdentity,
  describeOperation,
  discrepancyLabel,
  isDestructiveOperation,
  levelLabel,
  operationButtonLabel,
  targetLabel,
} from "@/lib/access/describe";
import {
  DISCREPANCY_AREA_LABELS,
  discrepancyArea,
} from "@/lib/access/discrepancy-area";
import type { DiscrepancyArea } from "@/lib/access/discrepancy-area";
import type { Discrepancy, PlannedOperation } from "@/lib/access/types";
import type { KeepRepoPermissionValues } from "@/lib/schemas/access";

import { useApplyOperations } from "./use-apply-operations";

function expectedText(discrepancy: Discrepancy) {
  if (discrepancy.expected === null) {
    return "brak dostępu";
  }
  const level =
    discrepancy.expected.level === null
      ? ""
      : ` (${levelLabel(discrepancy.expected.level)})`;
  return `dostęp${level}`;
}

function actualText(discrepancy: Discrepancy) {
  if (discrepancy.kind === "repo_permission_mismatch") {
    const permission = discrepancy.details?.actual;
    if (typeof permission === "string") {
      return `dostęp (${levelLabel(permission)})`;
    }
  }
  if (discrepancy.actual === null) {
    return "brak";
  }
  const level =
    discrepancy.actual.level === null
      ? ""
      : ` (${levelLabel(discrepancy.actual.level)})`;
  return `${MEMBERSHIP_STATE_LABELS[discrepancy.actual.state]}${level}`;
}

function reasonText(discrepancy: Discrepancy) {
  const identityReason =
    discrepancy.kind === "missing_identity"
      ? describeMissingIdentity(discrepancy.details)
      : null;
  if (identityReason !== null) {
    return identityReason;
  }
  const expectedReasons =
    discrepancy.expected?.reasons.map(({ label }) => label).join(", ") ?? "";
  if (expectedReasons !== "") {
    return expectedReasons;
  }
  const operationReasons = discrepancy.operations[0]?.reasons.join(", ") ?? "";
  return operationReasons === ""
    ? "Żadna reguła nie przyznaje tego dostępu."
    : operationReasons;
}

/** Refused by the server whoever asks, so the reason is shown up front. */
function isInviteRefused(operation: PlannedOperation) {
  return operation.precondition === "no_org_rule";
}

function keepRepoProps(discrepancy: Discrepancy) {
  const { details, target } = discrepancy;
  return discrepancy.kind === "repo_permission_mismatch" &&
    target !== null &&
    typeof details?.teamId === "string" &&
    typeof details.repoName === "string"
    ? {
        teamId: details.teamId,
        repoId: target.id,
        teamLabel:
          typeof details.teamLabel === "string"
            ? details.teamLabel
            : details.teamId,
        repoName: details.repoName,
        actual: (details.actual ?? null) as KeepRepoPermissionValues["actual"],
        expected: (details.expected ??
          null) as KeepRepoPermissionValues["expected"],
      }
    : null;
}

const WRAPPING_BUTTON =
  "md:h-auto md:min-h-8 md:max-w-full md:shrink md:text-left md:whitespace-normal";

/**
 * Without a Google address nothing can run yet; the row offers to confirm
 * the proposed one instead.
 */
function operationsOf(discrepancy: Discrepancy) {
  return discrepancy.provider === "google_drive" &&
    discrepancy.kind === "missing_identity"
    ? []
    : discrepancy.operations;
}

function proposedAddress(discrepancy: Discrepancy): string | null {
  const address = discrepancy.details?.proposedIdentity;
  return typeof address === "string" ? address : null;
}

/**
 * Discrepancies between expected and actual access, with filters, multi
 * selection and „Wykonaj sugerowane" (the first suggested operation of
 * each selected row). Rows also offer every alternative operation.
 */
export function DiscrepancyTable({
  discrepancies,
  labels,
  canApply,
  canConfigure = false,
  canLink = false,
  showMember = true,
  initialArea = null,
}: {
  discrepancies: Discrepancy[];
  labels: DescribeLabels;
  canApply: boolean;
  /** May add exceptions („Zostaw"). */
  canConfigure?: boolean;
  /** Whether proposed account addresses may be confirmed (the board). */
  canLink?: boolean;
  showMember?: boolean;
  /** Preselected GitHub area, from the overview's links. */
  initialArea?: DiscrepancyArea | null;
}) {
  const [area, setArea] = useState<string>(initialArea ?? "all");
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState("all");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const { apply, pending, dialog } = useApplyOperations(labels);

  const filtered = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    return discrepancies.filter((discrepancy) => {
      if (kind !== "all" && discrepancy.kind !== kind) {
        return false;
      }
      if (area !== "all" && discrepancyArea(discrepancy) !== area) {
        return false;
      }
      if (normalized === "") {
        return true;
      }
      const haystack = [
        discrepancy.memberId === null
          ? ""
          : (labels.members?.[discrepancy.memberId] ?? ""),
        accountName(discrepancy.account),
        discrepancy.target === null
          ? ""
          : targetLabel(discrepancy.target, labels),
      ]
        .join(" ")
        .toLowerCase();
      return haystack.includes(normalized);
    });
  }, [discrepancies, area, kind, query, labels]);
  const hasAreas = discrepancies.some((row) => discrepancyArea(row) !== null);

  const kinds = [...new Set(discrepancies.map((row) => row.kind))];
  const { rows, pagination, setPage } = useListPagination(filtered);
  const selectable = rows.filter(
    (row) =>
      operationsOf(row).length > 0 && !isInviteRefused(row.operations[0]),
  );
  const selectedRows = selectable.filter((row) => selected.has(row.key));

  function toggle(key: string, checked: boolean) {
    const next = new Set(selected);
    if (checked) {
      next.add(key);
    } else {
      next.delete(key);
    }
    setSelected(next);
  }

  return (
    <div className="space-y-3">
      {dialog}
      {discrepancies.some(({ operations }) =>
        operations.some((operation) => isInviteRefused(operation)),
      ) ? (
        <Alert variant="warning">
          <TriangleAlert />
          <AlertDescription>{NO_ORG_RULE_MESSAGE}</AlertDescription>
        </Alert>
      ) : null}
      <ListFilters
        query={query}
        onQueryChange={(value) => {
          setQuery(value);
          setPage(1);
          setSelected(new Set());
        }}
        queryPlaceholder="Szukaj: osoba, konto, cel…"
        selects={[
          ...(hasAreas || area !== "all"
            ? [
                {
                  value: area,
                  onValueChange: (value: string) => {
                    setArea(value);
                    setPage(1);
                    setSelected(new Set());
                  },
                  placeholder: "Obszar",
                  options: [
                    { value: "all", label: "Wszystkie obszary" },
                    ...Object.entries(DISCREPANCY_AREA_LABELS).map(
                      ([value, label]) => ({ value, label }),
                    ),
                  ],
                },
              ]
            : []),
          {
            value: kind,
            onValueChange: (value) => {
              setKind(value);
              setPage(1);
              setSelected(new Set());
            },
            placeholder: "Typ rozbieżności",
            options: [
              { value: "all", label: "Wszystkie typy" },
              ...kinds.map((value) => ({
                value,
                label: DISCREPANCY_KIND_LABELS[value],
              })),
            ],
          },
        ]}
      >
        {canApply ? (
          <Button
            type="button"
            disabled={pending || selectedRows.length === 0}
            onClick={() => {
              void apply(selectedRows.map((row) => operationsOf(row)[0])).then(
                (applied) => {
                  if (applied) {
                    setSelected(new Set());
                  }
                },
              );
            }}
          >
            <Check aria-hidden="true" data-icon="inline-start" />
            Wykonaj sugerowane ({selectedRows.length})
          </Button>
        ) : null}
      </ListFilters>
      {/* Wraps on wider screens, so that the actions stay in view. */}
      <Table className="md:[&_td]:whitespace-normal">
        <TableHeader>
          <TableRow>
            {canApply ? (
              <TableHead className="w-8">
                <Checkbox
                  aria-label="Zaznacz wszystkie na tej stronie"
                  checked={
                    selectable.length > 0 &&
                    selectedRows.length === selectable.length
                      ? true
                      : selectedRows.length > 0
                        ? "indeterminate"
                        : false
                  }
                  onCheckedChange={(checked) => {
                    setSelected(
                      checked === true
                        ? new Set(selectable.map((row) => row.key))
                        : new Set(),
                    );
                  }}
                />
              </TableHead>
            ) : null}
            {showMember ? <TableHead>Osoba / zespół</TableHead> : null}
            <TableHead>Rozbieżność</TableHead>
            <TableHead>Powinno być</TableHead>
            <TableHead>Jest</TableHead>
            <TableHead>Powód</TableHead>
            {canApply ? <TableHead>Akcje</TableHead> : null}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((discrepancy) => {
            const keep = canConfigure ? keepRepoProps(discrepancy) : null;
            return (
              <TableRow key={discrepancy.key}>
                {canApply ? (
                  <TableCell>
                    {operationsOf(discrepancy).length === 0 ||
                    isInviteRefused(discrepancy.operations[0]) ? null : (
                      <Checkbox
                        aria-label="Zaznacz"
                        checked={selected.has(discrepancy.key)}
                        onCheckedChange={(checked) => {
                          toggle(discrepancy.key, checked === true);
                        }}
                      />
                    )}
                  </TableCell>
                ) : null}
                {showMember ? (
                  <TableCell className="space-y-0.5">
                    {discrepancy.memberId === null ? (
                      <span className="text-muted-foreground">
                        {discrepancy.kind === "repo_permission_mismatch" &&
                        typeof discrepancy.details?.teamLabel === "string"
                          ? discrepancy.details.teamLabel
                          : "spoza HRownika"}
                      </span>
                    ) : (
                      <Link
                        href={`/members/${discrepancy.memberId}`}
                        className="font-medium hover:underline"
                      >
                        {labels.members?.[discrepancy.memberId] ?? "Członek"}
                      </Link>
                    )}
                    {discrepancy.account === null ? null : (
                      <p className="text-muted-foreground text-xs">
                        {accountName(discrepancy.account)}
                      </p>
                    )}
                  </TableCell>
                ) : null}
                <TableCell className="space-y-1">
                  <Badge
                    variant={
                      discrepancy.kind === "extra_access"
                        ? "destructive"
                        : "outline"
                    }
                  >
                    {discrepancyLabel(discrepancy)}
                  </Badge>
                  {discrepancy.target === null ? null : (
                    <div className="text-sm">
                      {discrepancy.target.kind === "github_repo" &&
                      targetLabel(discrepancy.target, labels).includes("/") ? (
                        <GitHubRepoLink
                          fullName={targetLabel(discrepancy.target, labels)}
                        />
                      ) : (
                        targetLabel(discrepancy.target, labels)
                      )}
                    </div>
                  )}
                </TableCell>
                <TableCell className="text-sm">
                  {expectedText(discrepancy)}
                </TableCell>
                <TableCell className="text-sm">
                  {actualText(discrepancy)}
                </TableCell>
                <TableCell className="text-muted-foreground min-w-32 text-xs whitespace-normal">
                  <p>{reasonText(discrepancy)}</p>
                  {discrepancy.candidates.length === 0 ? null : (
                    <p>
                      Może to być:{" "}
                      {discrepancy.candidates
                        .map(({ fullName }) => fullName)
                        .join(", ")}
                    </p>
                  )}
                </TableCell>
                {canApply ? (
                  <TableCell>
                    <div className="flex flex-wrap gap-1">
                      {canLink &&
                      discrepancy.memberId !== null &&
                      proposedAddress(discrepancy) !== null ? (
                        <UseProposedAddressButton
                          memberId={discrepancy.memberId}
                          address={proposedAddress(discrepancy) ?? ""}
                          className={WRAPPING_BUTTON}
                        />
                      ) : null}
                      {operationsOf(discrepancy).map((operation, index) => (
                        <Button
                          // eslint-disable-next-line react/no-array-index-key
                          key={index}
                          type="button"
                          size="sm"
                          className={WRAPPING_BUTTON}
                          variant={
                            isDestructiveOperation(operation)
                              ? "destructive"
                              : index === 0
                                ? "default"
                                : "outline"
                          }
                          disabled={pending || isInviteRefused(operation)}
                          title={describeOperation(operation, labels)}
                          onClick={() => void apply([operation])}
                        >
                          <OperationIcon operation={operation} />
                          {operationButtonLabel(operation)}
                        </Button>
                      ))}
                      {keep === null ? null : (
                        <KeepRepoPermissionDialog {...keep} />
                      )}
                    </div>
                  </TableCell>
                ) : null}
              </TableRow>
            );
          })}
          {filtered.length === 0 ? (
            <TableRow>
              <TableCell
                colSpan={4 + Number(showMember) + (canApply ? 2 : 0)}
                className="text-muted-foreground text-center"
              >
                Brak rozbieżności.
              </TableCell>
            </TableRow>
          ) : null}
        </TableBody>
      </Table>
      <ListPagination
        {...pagination}
        noun="rozbieżność"
        onPageChange={(page) => {
          setPage(page);
          setSelected(new Set());
        }}
      />
    </div>
  );
}
