"use client";
import { Check, X } from "lucide-react";
import { useCallback, useRef, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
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
import { isRoleAuthorityError } from "@/lib/roles/messages";
import { showActionError } from "@/lib/show-action-error";

import type { AccessApplyState } from "./access-diff-panel";
import {
  AccessDiffPanel,
  defaultApplyState,
  toApprovals,
} from "./access-diff-panel";
import { AccessResults } from "./access-results";

/** Anything a confirmed action may return: platform results, if any. */
export interface ConfirmedResult {
  executions?: BatchExecutionResult[];
}

export interface ConfirmedSubmit<R extends ConfirmedResult> {
  /** Server action computing the platform diff of the change. */
  preview: () => Promise<AccessPreview>;
  /** The same server action, committing with the approved diff. */
  commit: (approved: AccessApprovals) => Promise<R>;
  title?: string;
  confirmLabel?: string;
  destructive?: boolean;
}

type Phase = "review" | "committing" | "results";

interface DialogState {
  phase: Phase;
  preview: AccessPreview;
  apply: AccessApplyState;
  executions: BatchExecutionResult[];
  options: ConfirmedSubmit<ConfirmedResult>;
}

function executionsOf(result: ConfirmedResult): BatchExecutionResult[] {
  return result.executions ?? [];
}

/**
 * Two-step save for changes that affect platform access (PLAN.md „Cykl
 * życia członka"): previews the diff and, only when there is one, asks for
 * confirmation in a dialog with the `AccessDiffPanel`. Without a configured
 * platform or without operations it saves right away, like before. Results
 * that need attention (invite links, failures, queued work) are shown
 * before `run` resolves.
 *
 * `run` resolves with the action's result, or `null` when cancelled; it
 * rejects with the action's error (show it with `showActionError`).
 */
export function useAccessConfirmedSubmit() {
  const [state, setState] = useState<DialogState | null>(null);
  const settle = useRef<{
    resolve: (value: ConfirmedResult | null) => void;
    reject: (error: unknown) => void;
    result: ConfirmedResult | null;
  } | null>(null);

  const close = useCallback((value: ConfirmedResult | null) => {
    settle.current?.resolve(value);
    settle.current = null;
    setState(null);
  }, []);

  function fail(error: unknown) {
    settle.current?.reject(error);
    settle.current = null;
    setState(null);
  }

  // Stable, so callers can keep it in effect/callback dependencies.
  const run = useCallback(
    async <R extends ConfirmedResult>(
      options: ConfirmedSubmit<R>,
    ): Promise<R | null> => {
      // A new run supersedes a dialog still open from the previous one.
      close(null);
      const preview = await options.preview();
      if (!previewHasChanges(preview)) {
        const result = await options.commit({});
        for (const note of preview.notes ?? []) {
          toast.warning(note);
        }
        if (!executionsNeedAttention(executionsOf(result))) {
          return result;
        }
        return new Promise<R | null>((resolve, reject) => {
          close(null);
          settle.current = {
            resolve: resolve as (value: ConfirmedResult | null) => void,
            reject,
            result,
          };
          setState({
            phase: "results",
            preview,
            apply: {},
            executions: executionsOf(result),
            options: options as ConfirmedSubmit<ConfirmedResult>,
          });
        });
      }
      return new Promise<R | null>((resolve, reject) => {
        close(null);
        settle.current = {
          resolve: resolve as (value: ConfirmedResult | null) => void,
          reject,
          result: null,
        };
        setState({
          phase: "review",
          preview,
          apply: defaultApplyState(preview),
          executions: [],
          options: options as ConfirmedSubmit<ConfirmedResult>,
        });
      });
    },
    [close],
  );

  async function confirm() {
    if (state === null) {
      return;
    }
    setState({ ...state, phase: "committing" });
    try {
      const result = await state.options.commit(
        toApprovals(state.preview, state.apply),
      );
      if (executionsNeedAttention(executionsOf(result))) {
        if (settle.current !== null) {
          settle.current.result = result;
        }
        setState({
          ...state,
          phase: "results",
          executions: executionsOf(result),
        });
        return;
      }
      close(result);
    } catch (error) {
      if (isRedirectError(error)) {
        // Hand it to the caller of `run`; throwing here would be unhandled.
        fail(error);
        return;
      }
      if (isRoleAuthorityError(error)) {
        fail(error);
        return;
      }
      showActionError(error);
      if (refusalMessage(error) === STALE_PREVIEW_MESSAGE) {
        // Show the new diff right away instead of making the user start over.
        try {
          const preview = await state.options.preview();
          setState({
            ...state,
            phase: "review",
            preview,
            apply: defaultApplyState(preview),
          });
          return;
        } catch (previewError) {
          showActionError(previewError);
        }
      }
      setState({ ...state, phase: "review" });
    }
  }

  const options = state?.options;
  const dialog =
    state === null || options === undefined ? null : (
      <Dialog
        open
        onOpenChange={(open) => {
          if (!open && state.phase !== "committing") {
            close(
              state.phase === "results"
                ? (settle.current?.result ?? null)
                : null,
            );
          }
        }}
      >
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>
              {state.phase === "results"
                ? "Wynik zmian na platformach"
                : (options.title ?? "Zmiany dostępów na platformach")}
            </DialogTitle>
            <DialogDescription>
              {state.phase === "results"
                ? "Zapisaliśmy zmianę w HRowniku. Oto, co się stało na platformach:"
                : "Ta zmiana wpływa na dostępy poza HRownikiem. Sprawdź, co się zmieni, zanim zapiszesz."}
            </DialogDescription>
          </DialogHeader>
          {state.phase === "results" ? (
            <AccessResults
              executions={state.executions}
              labels={state.preview.labels}
              planned={state.preview.providers.flatMap(
                ({ operations }) => operations,
              )}
            />
          ) : (
            <>
              {(state.preview.notes ?? []).map((note) => (
                <p key={note} className="text-muted-foreground text-sm">
                  {note}
                </p>
              ))}
              <AccessDiffPanel
                preview={state.preview}
                apply={state.apply}
                disabled={state.phase === "committing"}
                onApplyChange={(provider, apply) => {
                  setState({
                    ...state,
                    apply: { ...state.apply, [provider]: apply },
                  });
                }}
              />
            </>
          )}
          <DialogFooter>
            {state.phase === "results" ? (
              <Button
                type="button"
                onClick={() => {
                  close(settle.current?.result ?? null);
                }}
              >
                <Check aria-hidden="true" data-icon="inline-start" />
                Gotowe
              </Button>
            ) : (
              <>
                <Button
                  type="button"
                  variant="outline"
                  disabled={state.phase === "committing"}
                  onClick={() => {
                    close(null);
                  }}
                >
                  <X aria-hidden="true" data-icon="inline-start" />
                  Anuluj
                </Button>
                <Button
                  type="button"
                  variant={
                    options.destructive === true ? "destructive" : "default"
                  }
                  disabled={state.phase === "committing"}
                  onClick={() => void confirm()}
                >
                  {state.phase === "committing" ? (
                    <Spinner data-icon="inline-start" />
                  ) : (
                    <Check aria-hidden="true" data-icon="inline-start" />
                  )}
                  {options.confirmLabel ?? "Zapisz"}
                </Button>
              </>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    );

  return { run, dialog };
}
