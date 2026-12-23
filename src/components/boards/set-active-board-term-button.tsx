"use client";
import { Check } from "lucide-react";
import { useState } from "react";

import { previewActiveBoardTerm, setActiveBoardTerm } from "@/actions/boards";
import { useAccessConfirmedSubmit } from "@/components/access/use-access-confirmed-submit";
import { Button } from "@/components/ui/button";
import type { OperationDecision } from "@/lib/authorization/decisions";
import { showActionError } from "@/lib/show-action-error";

export function SetActiveBoardTermButton({
  decision,
  boardTermId,
}: {
  decision: OperationDecision;
  boardTermId: string;
}) {
  const [pending, setPending] = useState(false);
  const confirmAccess = useAccessConfirmedSubmit();

  async function handleClick() {
    setPending(true);
    try {
      await confirmAccess.run({
        preview: async () => previewActiveBoardTerm(boardTermId),
        commit: async (approved) => setActiveBoardTerm(boardTermId, approved),
        title: "Zmiany dostępów po zmianie kadencji",
        confirmLabel: "Ustaw jako aktywny",
      });
    } catch (error_) {
      showActionError(error_);
    } finally {
      setPending(false);
    }
  }

  if (!decision.allowed) {
    return null;
  }

  return (
    <div className="space-y-1">
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={pending}
        onClick={() => void handleClick()}
      >
        <Check aria-hidden="true" data-icon="inline-start" />
        Ustaw jako aktywny
      </Button>
    </div>
  );
}
