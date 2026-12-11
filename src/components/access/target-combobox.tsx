"use client";

import { Combobox } from "@/components/ui/combobox";
import type { AccessTargetRow } from "@/lib/access/views";

/** Picks a target from the `access_target` catalogue (refreshed by scans) — no pasting ids. */
export function TargetCombobox({
  targets,
  value,
  onValueChange,
  id,
  invalid,
}: {
  targets: AccessTargetRow[];
  value: string;
  onValueChange: (target: AccessTargetRow | null) => void;
  id?: string;
  invalid?: boolean;
}) {
  return (
    <Combobox
      id={id}
      aria-invalid={invalid}
      options={targets.map((target) => ({
        value: target.externalId,
        label: target.deleted
          ? `${target.label} (usunięty na platformie)`
          : target.manageable
            ? target.label
            : `${target.label} (bot nie może nim zarządzać)`,
      }))}
      value={value}
      onValueChange={(next) => {
        onValueChange(
          targets.find((target) => target.externalId === next) ?? null,
        );
      }}
      placeholder="Wybierz cel"
      searchPlaceholder="Szukaj celu…"
      emptyText="Lista jest pusta. Uruchom skan, żeby ją pobrać."
    />
  );
}
