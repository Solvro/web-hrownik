"use client";
import { Check } from "lucide-react";
import { useState } from "react";

import { setActiveBoardTerm } from "@/actions/boards";
import { useRoleAuthority } from "@/components/roles/role-authority-provider";
import { Button } from "@/components/ui/button";
import { showActionError } from "@/lib/show-action-error";

export function SetActiveBoardTermButton({
  boardTermId,
}: {
  boardTermId: string;
}) {
  const { hints } = useRoleAuthority();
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

  if (hints?.isTop !== true) {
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
