"use client";

import { useState } from "react";

import { setActiveBoardTerm } from "@/actions/boards";
import { Button } from "@/components/ui/button";
import { showActionError } from "@/lib/show-action-error";

export function SetActiveBoardTermButton({
  boardTermId,
}: {
  boardTermId: string;
}) {
  const [pending, setPending] = useState(false);

  async function handleClick() {
    setPending(true);
    try {
      await setActiveBoardTerm(boardTermId);
    } catch (error_) {
      showActionError(error_);
    } finally {
      setPending(false);
    }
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
        Ustaw jako aktywny
      </Button>
    </div>
  );
}
