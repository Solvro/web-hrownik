"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";

import { setProjectReadmeAutoUpdate } from "@/actions/publishing";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldLabel,
} from "@/components/ui/field";
import { Switch } from "@/components/ui/switch";
import { showActionError } from "@/lib/show-action-error";

export function AutoUpdateSwitch({
  projectId,
  enabled,
}: {
  projectId: string;
  enabled: boolean;
}) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  // Moves at once; the server value arrives with the refresh.
  const [checked, setChecked] = useState(enabled);

  async function change(next: boolean) {
    setPending(true);
    setChecked(next);
    try {
      await setProjectReadmeAutoUpdate(projectId, next);
      toast.success(
        next
          ? "Włączono automatyczne aktualizacje"
          : "Wyłączono automatyczne aktualizacje",
      );
      router.refresh();
    } catch (error) {
      setChecked(!next);
      showActionError(error);
    } finally {
      setPending(false);
    }
  }

  return (
    <Field orientation="horizontal">
      <Switch
        id="readme-auto-update"
        checked={checked}
        disabled={pending}
        onCheckedChange={(next) => void change(next)}
      />
      <FieldContent>
        <FieldLabel htmlFor="readme-auto-update">
          Aktualizuj automatycznie
        </FieldLabel>
        <FieldDescription>
          Po zmianie w zespole HRownik sam zapisze nową listę w README.
        </FieldDescription>
      </FieldContent>
    </Field>
  );
}
