"use client";

import { Plus } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";

import { createAccessRule, previewCreateAccessRule } from "@/actions/access";
import { memberStatusLabels } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { TARGET_KIND_LABELS, levelLabel } from "@/lib/access/describe";
import type { AccessRuleFormValues } from "@/lib/schemas/access";
import { showActionError } from "@/lib/show-action-error";

import { useAccessConfirmedSubmit } from "./use-access-confirmed-submit";

/** Default rules that don't exist yet, each added only on request. */
export function DefaultRuleSuggestions({
  rules,
}: {
  rules: AccessRuleFormValues[];
}) {
  const router = useRouter();
  const confirmAccess = useAccessConfirmedSubmit();
  const [pending, setPending] = useState<string | null>(null);
  if (rules.length === 0) {
    return null;
  }

  async function add(rule: AccessRuleFormValues) {
    setPending(rule.targetId);
    try {
      const saved = await confirmAccess.run({
        preview: async () => previewCreateAccessRule(rule),
        commit: async (approved) => createAccessRule(rule, approved),
        title: "Zmiany dostępów po zapisaniu reguły",
      });
      if (saved !== null) {
        toast.success("Reguła dodana");
        router.refresh();
      }
    } catch (error) {
      showActionError(error);
    } finally {
      setPending(null);
    }
  }

  return (
    <section className="space-y-2 rounded-lg border border-dashed p-3 text-sm">
      <h3 className="font-medium">Proponowane reguły</h3>
      <p className="text-muted-foreground text-xs">
        Nie dodajemy ich sami. Jeśli reguła coś zmienia na platformie, przed
        zapisaniem zobaczysz listę zmian.
      </p>
      <ul className="space-y-2">
        {rules.map((rule) => (
          <li
            key={`${rule.targetKind}:${rule.targetId}`}
            className="flex flex-wrap items-center justify-between gap-2"
          >
            <span className="wrap-anywhere">
              <span className="text-muted-foreground">Status: </span>
              {rule.statuses
                .map((status) => memberStatusLabels[status])
                .join(", ")}
              <span className="text-muted-foreground">
                {" → "}
                {rule.targetLabel === TARGET_KIND_LABELS[rule.targetKind]
                  ? ""
                  : `${TARGET_KIND_LABELS[rule.targetKind]}: `}
              </span>
              {rule.targetLabel}
              {rule.accessLevel === undefined || rule.accessLevel === ""
                ? null
                : ` (${levelLabel(rule.accessLevel)})`}
            </span>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={pending !== null}
              onClick={() => void add(rule)}
            >
              {pending === rule.targetId ? (
                <Spinner data-icon="inline-start" />
              ) : (
                <Plus aria-hidden="true" data-icon="inline-start" />
              )}
              Dodaj
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}
