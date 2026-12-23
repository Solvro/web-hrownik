"use client";

import { Check, RotateCcw } from "lucide-react";
import { useState } from "react";

import { setActionItemStatus } from "@/actions/meetings";
import { Button } from "@/components/ui/button";
import { showActionError } from "@/lib/show-action-error";

/** Switches an action item between open and done. */
export function ActionStatusButton({
  itemId,
  done,
}: {
  itemId: string;
  done: boolean;
}) {
  const [pending, setPending] = useState(false);
  return (
    <Button
      type="button"
      size="sm"
      variant="outline"
      disabled={pending}
      onClick={() => {
        setPending(true);
        setActionItemStatus(itemId, done ? "open" : "done")
          .catch(showActionError)
          .finally(() => {
            setPending(false);
          });
      }}
    >
      {done ? (
        <RotateCcw data-icon="inline-start" />
      ) : (
        <Check data-icon="inline-start" />
      )}
      {done ? "Otwórz ponownie" : "Oznacz jako zrobione"}
    </Button>
  );
}
