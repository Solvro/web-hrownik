"use client";

import { useId } from "react";

import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import {
  BLOCKED_UNAUTHORIZED_MESSAGE,
  NO_ORG_RULE_MESSAGE,
  PROVIDER_LOCATIVE,
  describePrecondition,
  groupByMember,
} from "@/lib/access/describe";
import type {
  AccessPreview,
  AccessPreviewProvider,
} from "@/lib/access/operations";
import type { AccessProviderKey } from "@/lib/access/types";

import { AccessOperationRow } from "./access-operation-row";

export type AccessApplyState = Partial<Record<AccessProviderKey, boolean>>;

/** „Zastosuj zmiany także na …" defaults: checked when something can be applied. */
export function defaultApplyState(preview: AccessPreview): AccessApplyState {
  return Object.fromEntries(
    preview.providers.map((provider) => [
      provider.key,
      provider.applyByDefault,
    ]),
  );
}

/** The approvals a confirmed mutation sends back with its fingerprints. */
export function toApprovals(preview: AccessPreview, apply: AccessApplyState) {
  return Object.fromEntries(
    preview.providers.map((provider) => [
      provider.key,
      {
        apply: apply[provider.key] === true,
        fingerprint: provider.fingerprint,
      },
    ]),
  );
}

function involvesSeveralMembers(provider: AccessPreviewProvider) {
  const memberIds = new Set(
    [
      ...provider.operations,
      ...provider.blocked.map(({ operation }) => operation),
    ].map(({ memberId }) => memberId),
  );
  return memberIds.size > 1;
}

function ProviderSection({
  provider,
  preview,
  apply,
  onApplyChange,
  disabled,
  byMember,
}: {
  provider: AccessPreviewProvider;
  preview: AccessPreview;
  apply: boolean;
  onApplyChange?: (apply: boolean) => void;
  disabled: boolean;
  byMember: boolean;
}) {
  const checkboxId = useId();
  const showMember = !byMember && involvesSeveralMembers(provider);
  const canApply = provider.operations.length > 0;
  const entries = [
    ...provider.operations.map((operation, index) => ({
      key: `${index}`,
      operation,
      blocked: false,
      note:
        operation.precondition === null
          ? undefined
          : describePrecondition(operation.precondition, operation.target),
    })),
    ...provider.blocked.map(({ operation, reason }, index) => ({
      key: `blocked-${index}`,
      operation,
      blocked: true,
      // Explained once below the list.
      note:
        operation.precondition === "no_org_rule"
          ? undefined
          : reason === "unauthorized" || operation.precondition === null
            ? BLOCKED_UNAUTHORIZED_MESSAGE
            : describePrecondition(operation.precondition, operation.target),
    })),
  ];
  const rows = (items: typeof entries) =>
    items.map(({ key, operation, blocked, note }) => (
      <AccessOperationRow
        // Operations have no id before they are approved.
        key={key}
        operation={operation}
        labels={preview.labels}
        avatars={preview.labels.avatars}
        matchedAccounts={preview.labels.matchedAccounts}
        showMember={showMember}
        blocked={blocked}
        reasons={operation.reasons}
        note={note}
      />
    ));

  return (
    <section className="space-y-2 rounded-lg border p-3">
      <div className="flex items-center gap-2">
        <Checkbox
          id={checkboxId}
          checked={canApply ? apply : false}
          disabled={disabled || !canApply || onApplyChange === undefined}
          onCheckedChange={(checked) => onApplyChange?.(checked === true)}
        />
        <Label htmlFor={checkboxId} className="font-medium">
          Zastosuj zmiany także {PROVIDER_LOCATIVE[provider.key]}
        </Label>
      </div>
      {canApply && !apply ? (
        <p className="text-muted-foreground text-xs">
          Zmiana zapisze się tylko w HRowniku. Różnice pojawią się jako
          rozbieżności.
        </p>
      ) : null}
      {byMember ? (
        <ul className="space-y-3">
          {groupByMember(
            entries,
            ({ operation }) => operation.memberId,
            preview.labels,
          ).map((group) => (
            <li key={group.memberId ?? ""} className="space-y-1">
              {group.name === null ? null : (
                <p className="text-sm font-medium">{group.name}</p>
              )}
              <ul className="space-y-1">{rows(group.items)}</ul>
            </li>
          ))}
        </ul>
      ) : (
        <ul className="space-y-1">{rows(entries)}</ul>
      )}
      {provider.blocked.some(
        ({ operation }) => operation.precondition === "no_org_rule",
      ) ? (
        <p className="text-destructive text-xs">{NO_ORG_RULE_MESSAGE}</p>
      ) : null}
    </section>
  );
}

/**
 * The platform changes of an operation in HRownik, one section per
 * platform with its „Zastosuj zmiany także na …" checkbox. Removals are
 * highlighted; operations that need the board or a precondition are shown
 * greyed out with the reason and never executed.
 */
export function AccessDiffPanel({
  preview,
  apply,
  onApplyChange,
  disabled = false,
  byMember = false,
}: {
  preview: AccessPreview;
  apply: AccessApplyState;
  onApplyChange?: (provider: AccessProviderKey, apply: boolean) => void;
  disabled?: boolean;
  /** For changes of several people: a heading per person. */
  byMember?: boolean;
}) {
  const providers = preview.providers.filter(
    (provider) => provider.operations.length > 0 || provider.blocked.length > 0,
  );
  return (
    <div className="space-y-3">
      {providers.map((provider) => (
        <ProviderSection
          key={provider.key}
          provider={provider}
          preview={preview}
          apply={apply[provider.key] === true}
          onApplyChange={
            onApplyChange === undefined
              ? undefined
              : (checked) => {
                  onApplyChange(provider.key, checked);
                }
          }
          disabled={disabled}
          byMember={byMember}
        />
      ))}
    </div>
  );
}
