"use client";
import { Check, Trash2, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";

import type { AccessApplyState } from "@/components/access/access-diff-panel";
import {
  AccessDiffPanel,
  defaultApplyState,
  toApprovals,
} from "@/components/access/access-diff-panel";
import { AccessResults } from "@/components/access/access-results";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Spinner } from "@/components/ui/spinner";
import {
  executionsNeedAttention,
  previewHasChanges,
} from "@/lib/access/describe";
import type { BatchExecutionResult } from "@/lib/access/executor";
import { STALE_PREVIEW_MESSAGE } from "@/lib/access/messages";
import type { AccessApprovals, AccessPreview } from "@/lib/access/operations";
import { refusalMessage } from "@/lib/operation-error";
import { isRedirectError } from "@/lib/redirect-error";
import { showActionError } from "@/lib/show-action-error";

interface DeleteResult {
  executions?: BatchExecutionResult[];
  redirectTo?: string;
}

function asDeleteResult(value: unknown): DeleteResult {
  return typeof value === "object" && value !== null
    ? (value as DeleteResult)
    : {};
}

/**
 * Delete with a confirmation dialog. With `preview`, the dialog also lists
 * what the deletion changes on the platforms (e.g. removing a member's
 * accounts), checked by default, and shows the results when they need
 * attention before navigating on.
 */
export function DeleteButton({
  action,
  preview: loadAccessPreview,
  hasAccessProviders = true,
  confirmMessage,
  children,
  size,
  ariaLabel,
  disabled = false,
}: {
  action: (approved: AccessApprovals) => Promise<unknown>;
  preview?: () => Promise<AccessPreview>;
  /** False without a configured platform: the preview is skipped entirely. */
  hasAccessProviders?: boolean;
  confirmMessage: string;
  children: React.ReactNode;
  size?: React.ComponentProps<typeof Button>["size"];
  ariaLabel?: string;
  disabled?: boolean;
}) {
  const router = useRouter();
  const preview = hasAccessProviders ? loadAccessPreview : undefined;
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [diff, setDiff] = useState<AccessPreview | null>(null);
  const [apply, setApply] = useState<AccessApplyState>({});
  const [result, setResult] = useState<DeleteResult | null>(null);

  async function loadPreview() {
    if (preview === undefined) {
      return;
    }
    setDiff(null);
    try {
      const loaded = await preview();
      setDiff(loaded);
      setApply(defaultApplyState(loaded));
    } catch (error_) {
      showActionError(error_);
      setOpen(false);
    }
  }

  async function handleConfirm() {
    setPending(true);
    try {
      const outcome = asDeleteResult(
        await action(diff === null ? {} : toApprovals(diff, apply)),
      );
      setPending(false);
      if (executionsNeedAttention(outcome.executions ?? [])) {
        setResult(outcome);
        return;
      }
      setOpen(false);
    } catch (error_) {
      if (isRedirectError(error_)) {
        throw error_;
      }
      showActionError(error_);
      setPending(false);
      if (refusalMessage(error_) === STALE_PREVIEW_MESSAGE) {
        // The platforms changed meanwhile: show the new diff, keep the dialog.
        await loadPreview();
      }
    }
  }

  function finish() {
    const redirectTo = result?.redirectTo;
    setOpen(false);
    setResult(null);
    if (redirectTo === undefined) {
      router.refresh();
    } else {
      router.push(redirectTo);
    }
  }

  const loadingPreview = preview !== undefined && diff === null;
  const showDiff = diff !== null && previewHasChanges(diff);

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (result !== null) {
          finish();
          return;
        }
        if (pending) {
          return;
        }
        setOpen(next);
        if (next) {
          void loadPreview();
        }
      }}
    >
      <DialogTrigger asChild>
        <Button
          type="button"
          variant="destructive"
          size={size}
          aria-label={ariaLabel}
          disabled={disabled}
        >
          <Trash2 aria-hidden="true" data-icon="inline-start" />
          {children}
        </Button>
      </DialogTrigger>
      <DialogContent
        className={
          showDiff || result !== null
            ? "max-h-[90dvh] overflow-y-auto sm:max-w-xl"
            : undefined
        }
      >
        <DialogHeader>
          <DialogTitle>
            {result === null
              ? "Potwierdź usunięcie"
              : "Wynik zmian na platformach"}
          </DialogTitle>
          <DialogDescription>
            {result === null
              ? confirmMessage
              : "Usunięto z HRownika. Tak poszło na platformach:"}
          </DialogDescription>
        </DialogHeader>
        {result === null ? null : (
          <AccessResults
            executions={result.executions ?? []}
            labels={diff?.labels ?? {}}
            planned={diff?.providers.flatMap(({ operations }) => operations)}
          />
        )}
        {result === null && loadingPreview ? (
          <p className="text-muted-foreground flex items-center gap-2 text-sm">
            <Spinner /> Sprawdzam dostępy na platformach…
          </p>
        ) : null}
        {result === null && showDiff ? (
          <AccessDiffPanel
            preview={diff}
            apply={apply}
            disabled={pending}
            onApplyChange={(provider, checked) => {
              setApply((current) => ({ ...current, [provider]: checked }));
            }}
          />
        ) : null}
        <DialogFooter>
          {result === null ? (
            <>
              <Button
                type="button"
                variant="outline"
                disabled={pending}
                onClick={() => {
                  setOpen(false);
                }}
              >
                <X aria-hidden="true" data-icon="inline-start" />
                Anuluj
              </Button>
              <Button
                type="button"
                variant="destructive"
                disabled={disabled || pending || loadingPreview}
                onClick={() => void handleConfirm()}
              >
                <Trash2 aria-hidden="true" data-icon="inline-start" />

                {pending ? "Usuwam…" : "Usuń"}
              </Button>
            </>
          ) : (
            <Button type="button" onClick={finish}>
              <Check aria-hidden="true" data-icon="inline-start" />
              Gotowe
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
