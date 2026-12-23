"use client";

import { Pencil, Plus } from "lucide-react";
import { useRouter } from "next/navigation";
import { useId } from "react";

import {
  deleteAccessRule,
  previewDeleteAccessRule,
  previewTargetDelegation,
  setTargetDelegation,
} from "@/actions/access";
import { DeleteButton } from "@/components/delete-button";
import { ListPagination } from "@/components/list-pagination";
import { memberStatusLabels } from "@/components/status-badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useListPagination } from "@/hooks/use-list-pagination";
import { targetKey, targetProblem } from "@/lib/access/catalog";
import {
  SUBJECT_TYPE_LABELS,
  TARGET_KIND_LABELS,
  describeDelegation,
  levelLabel,
} from "@/lib/access/describe";
import type { AccessProviderKey, AccessSubjectType } from "@/lib/access/types";
import type {
  AccessRuleRow,
  AccessSubjectOptions,
  AccessTargetRow,
  TargetDelegationRow,
} from "@/lib/access/views";
import type { MemberStatus } from "@/lib/schemas/members";
import { showActionError } from "@/lib/show-action-error";

import { AccessRuleDialog } from "./access-rule-dialog";
import { useAccessConfirmedSubmit } from "./use-access-confirmed-submit";

function subjectName(rule: AccessRuleRow, subjects: AccessSubjectOptions) {
  if (rule.subjectType === "member_status") {
    return (rule.statuses ?? [])
      .map((status) => memberStatusLabels[status as MemberStatus])
      .join(", ");
  }
  const options = {
    section: subjects.sections,
    role_definition: subjects.roles,
    team: subjects.teams,
    project: subjects.projects,
    project_leads: subjects.projects,
  }[rule.subjectType];
  return options.find(({ id }) => id === rule.subjectId)?.name ?? "—";
}

function TargetProblemBadge({
  target,
}: {
  target: AccessTargetRow | undefined;
}) {
  const problem = target === undefined ? null : targetProblem(target);
  if (problem === null) {
    return null;
  }
  const notManageable =
    target?.kind === "drive"
      ? "HRownik nie jest jego Menedżerem"
      : "Bot nie może nią zarządzać";
  return (
    <Badge variant="destructive" className="mt-1 flex w-fit">
      {problem === "deleted" ? "Już nie istnieje" : notManageable}
    </Badge>
  );
}

function DelegationToggle({ row }: { row: TargetDelegationRow }) {
  const id = useId();
  const router = useRouter();
  const confirmAccess = useAccessConfirmedSubmit();
  const accessTargetId = row.accessTargetId;
  if (accessTargetId === null) {
    return null;
  }
  return (
    <div className="flex items-center gap-2">
      <Checkbox
        id={id}
        checked={row.delegationDisabled}
        onCheckedChange={(checked) => {
          const disabled = checked === true;
          confirmAccess
            .run({
              preview: async () =>
                previewTargetDelegation(accessTargetId, disabled),
              commit: async (approved) =>
                setTargetDelegation(accessTargetId, disabled, approved),
            })
            .then(() => {
              router.refresh();
            })
            .catch(showActionError);
        }}
      />
      <Label htmlFor={id} className="text-xs font-normal">
        Nie deleguj
      </Label>
    </div>
  );
}

/**
 * Rules „Kto → Co → Poziom" of one platform with editing, deletion (with a
 * diff) and the delegation of each target to project leaders.
 */
export function AccessRulesTable({
  provider,
  rules,
  targets,
  subjects,
  delegations = [],
  canEdit,
  subject,
}: {
  provider: AccessProviderKey;
  rules: AccessRuleRow[];
  targets: AccessTargetRow[];
  subjects: AccessSubjectOptions;
  delegations?: TargetDelegationRow[];
  canEdit: boolean;
  /** Only rules about this subject; new rules are created for it. */
  subject?: { type: Exclude<AccessSubjectType, "member_status">; id: string };
}) {
  const { rows, pagination } = useListPagination(rules);
  const delegationByTarget = new Map(
    delegations.map((row) => [targetKey(row.target), row]),
  );
  return (
    <div className="space-y-3">
      {canEdit ? (
        <AccessRuleDialog
          provider={provider}
          targets={targets}
          subjects={subjects}
          subject={subject}
          trigger={
            <Button type="button" size="sm" variant="outline">
              <Plus data-icon="inline-start" />
              Dodaj regułę
            </Button>
          }
        />
      ) : null}
      <Table>
        <TableHeader>
          <TableRow>
            {subject === undefined ? <TableHead>Kto</TableHead> : null}
            <TableHead>Co</TableHead>
            <TableHead>Poziom</TableHead>
            {delegations.length === 0 ? null : (
              <TableHead>Delegowanie</TableHead>
            )}
            {canEdit ? <TableHead className="w-24" /> : null}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((rule) => {
            const delegation = delegationByTarget.get(
              targetKey({ provider, kind: rule.targetKind, id: rule.targetId }),
            );
            return (
              <TableRow key={rule.id}>
                {subject === undefined ? (
                  <TableCell>
                    <span className="text-muted-foreground text-xs">
                      {SUBJECT_TYPE_LABELS[rule.subjectType]}:{" "}
                    </span>
                    {subjectName(rule, subjects)}
                  </TableCell>
                ) : null}
                <TableCell>
                  <span className="text-muted-foreground text-xs">
                    {TARGET_KIND_LABELS[rule.targetKind]}:{" "}
                  </span>
                  {rule.targetLabel}
                  <TargetProblemBadge
                    target={targets.find(
                      (target) =>
                        target.kind === rule.targetKind &&
                        target.externalId === rule.targetId,
                    )}
                  />
                  {rule.subjectType === "project_leads" &&
                  rule.targetKind === "github_team" ? (
                    <p className="text-muted-foreground text-xs">
                      Także „maintain” w repozytoriach projektu
                    </p>
                  ) : null}
                </TableCell>
                <TableCell>
                  {rule.accessLevel === null
                    ? "—"
                    : levelLabel(rule.accessLevel)}
                </TableCell>
                {delegations.length === 0 ? null : (
                  <TableCell className="min-w-48 space-y-1 text-xs whitespace-normal">
                    {delegation === undefined ? null : (
                      <>
                        <p className="text-muted-foreground">
                          {describeDelegation(
                            delegation.status,
                            delegation.projectName,
                          )}
                        </p>
                        {canEdit &&
                        (delegation.status.delegated ||
                          delegation.status.reason === "disabled") ? (
                          <DelegationToggle row={delegation} />
                        ) : null}
                      </>
                    )}
                  </TableCell>
                )}
                {canEdit ? (
                  <TableCell>
                    <div className="flex gap-1">
                      <AccessRuleDialog
                        provider={provider}
                        targets={targets}
                        subjects={subjects}
                        subject={subject}
                        rule={rule}
                        trigger={
                          <Button
                            type="button"
                            size="icon"
                            variant="ghost"
                            aria-label="Edytuj regułę"
                          >
                            <Pencil />
                          </Button>
                        }
                      />
                      <DeleteButton
                        size="sm"
                        action={deleteAccessRule.bind(null, rule.id)}
                        preview={previewDeleteAccessRule.bind(null, rule.id)}
                        confirmMessage="Usunąć tę regułę? Jeśli to ostatnia reguła dla tego celu, HRownik przestanie nim zarządzać."
                      >
                        Usuń
                      </DeleteButton>
                    </div>
                  </TableCell>
                ) : null}
              </TableRow>
            );
          })}
          {rules.length === 0 ? (
            <TableRow>
              <TableCell
                colSpan={
                  2 +
                  Number(subject === undefined) +
                  Number(delegations.length > 0) +
                  Number(canEdit)
                }
                className="text-muted-foreground text-center"
              >
                Brak reguł.
              </TableCell>
            </TableRow>
          ) : null}
        </TableBody>
      </Table>
      <ListPagination {...pagination} noun="reguła" />
    </div>
  );
}
