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
          ? `${target.label} (już nie istnieje)`
          : target.manageable
            ? target.label
            : `${target.label} (HRownik nie może tego zmieniać)`,
      }))}
      value={value}
      onValueChange={(next) => {
        onValueChange(
          targets.find((target) => target.externalId === next) ?? null,
        );
      }}
      placeholder="Wybierz cel"
      searchPlaceholder="Szukaj celu…"
      emptyText="Nic nie znaleziono. Jeśli czegoś brakuje, uruchom skan."
    />
  );
}
