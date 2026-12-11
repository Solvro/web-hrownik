"use client";
import { Check, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import {
  commitLinkRequestApproval,
  previewLinkRequestApproval,
  rejectLinkRequest,
} from "@/actions/github";
import { useAccessConfirmedSubmit } from "@/components/access/use-access-confirmed-submit";
import { Button } from "@/components/ui/button";
import { showActionError } from "@/lib/show-action-error";

/** Board decision on a member's account swap: approve shows the usual diff first. */
export function LinkRequestActions({ requestId }: { requestId: string }) {
  const router = useRouter();
  const confirmAccess = useAccessConfirmedSubmit();

  async function approve() {
    try {
      const saved = await confirmAccess.run({
        preview: async () => previewLinkRequestApproval(requestId),
        commit: async (approved) =>
          commitLinkRequestApproval(requestId, approved),
        confirmLabel: "Zatwierdź zmianę konta",
      });
      if (saved !== null) {
        toast.success("Zmieniono konto");
        router.refresh();
      }
    } catch (error) {
      showActionError(error);
    }
  }

  async function reject() {
    try {
      await rejectLinkRequest(requestId);
      toast.success("Prośba odrzucona");
      router.refresh();
    } catch (error) {
      showActionError(error);
    }
  }

  return (
    <div className="flex gap-2">
      {confirmAccess.dialog}
      <Button type="button" size="sm" onClick={() => void approve()}>
        <Check aria-hidden="true" data-icon="inline-start" />
        Zatwierdź
      </Button>
      <Button
        type="button"
        size="sm"
        variant="outline"
        onClick={() => void reject()}
      >
        <X aria-hidden="true" data-icon="inline-start" />
        Odrzuć
      </Button>
    </div>
  );
}
