import { refusalMessage } from "@/lib/operation-error";
import { isRedirectError } from "@/lib/redirect-error";
import { isRoleAuthorityError } from "@/lib/roles/messages";

import type { DescribeLabels } from "./describe";
import { executionsNeedAttention, previewHasChanges } from "./describe";
import type { BatchExecutionResult } from "./executor";
import { STALE_PREVIEW_MESSAGE } from "./messages";
import type { AccessApprovals, AccessPreview } from "./operations";
import type { AccessProviderKey, PlannedOperation } from "./types";

/** Anything a confirmed action may return: platform results, if any. */
export interface ConfirmedResult {
  executions?: BatchExecutionResult[];
}

export interface ConfirmedSubmit<R extends ConfirmedResult> {
  /** Server action computing the platform diff of the change. */
  preview: () => Promise<AccessPreview>;
  /** The same server action, committing with the approved diff. */
  commit: (approved: AccessApprovals) => Promise<R>;
  /**
   * Called when the results are put on screen, for a caller whose page does
   * not survive the save and has to move on behind the dialog. Skipped when
   * the person already moved on.
   */
  onResults?: (result: R) => void;
  title?: string;
  confirmLabel?: string;
  destructive?: boolean;
  /** The change concerns several people: show diff and results per person. */
  byMember?: boolean;
}

export interface ResultsContent {
  executions: BatchExecutionResult[];
  labels: DescribeLabels;
  planned?: PlannedOperation[];
  description: string;
  byMember?: boolean;
}

type ApplyState = Partial<Record<AccessProviderKey, boolean>>;

export type AccessDialogState =
  | {
      phase: "review" | "committing";
      preview: AccessPreview;
      apply: ApplyState;
      options: ConfirmedSubmit<ConfirmedResult>;
    }
  | ({ phase: "results" } & ResultsContent);

interface Settle {
  resolve: (value: ConfirmedResult | null) => void;
  reject: (error: unknown) => void;
}

interface Entry extends Settle {
  /** What closing the dialog resolves with: nothing until committed. */
  result: ConfirmedResult | null;
  /** The person left the page while the commit was running. */
  abandoned: boolean;
}

const SAVED_DESCRIPTION =
  "Zapisaliśmy zmianę w HRowniku. Oto, co się stało na platformach:";

/** A call, so that it is read anew after an `await`. */
function hasLeft(entry: Entry): boolean {
  return entry.abandoned;
}

function resultsContent(
  preview: AccessPreview,
  result: ConfirmedResult,
  byMember: boolean | undefined,
): AccessDialogState {
  return {
    phase: "results",
    executions: result.executions ?? [],
    labels: preview.labels,
    planned: preview.providers.flatMap(({ operations }) => operations),
    description: SAVED_DESCRIPTION,
    byMember,
  };
}

/**
 * The one access dialog of the app. It lives outside React, held by a
 * provider above the pages: a save often removes or replaces the component
 * that started it, and the results (with single-use invite links) have to
 * outlive it.
 *
 * Only one dialog is shown. A new one supersedes a diff still under review,
 * but waits for a running commit and for results not yet dismissed. Waiting
 * dialogs open one by one, each after the previous one was closed.
 */
export function createAccessDialogStore({
  defaultApply,
  warn,
  showError,
}: {
  defaultApply: (preview: AccessPreview) => ApplyState;
  warn: (message: string) => void;
  showError: (error: unknown) => void;
}) {
  let state: AccessDialogState | null = null;
  let entry: Entry | null = null;
  let navigations = 0;
  /** Numbers the runs, so that only the newest one opens a review. */
  let latestRun = 0;
  const listeners = new Set<() => void>();
  const waiting: (() => void)[] = [];

  function isBusy() {
    return state !== null && state.phase !== "review";
  }

  function emit(next: AccessDialogState | null) {
    state = next;
    for (const listener of listeners) {
      listener();
    }
  }

  function take(): Entry | null {
    const current = entry;
    entry = null;
    return current;
  }

  /** Opens the next queued dialog that is still wanted. */
  function wakeNext() {
    const show = state === null ? waiting.shift() : undefined;
    if (show !== undefined) {
      show();
      wakeNext();
    }
  }

  function close(value: ConfirmedResult | null) {
    take()?.resolve(value);
    emit(null);
    wakeNext();
  }

  function fail(error: unknown) {
    take()?.reject(error);
    emit(null);
    wakeNext();
  }

  /**
   * Resolves when `next` was shown and then closed, or with `null` when
   * `isWanted` says it is outdated before it could open.
   */
  async function open(
    next: AccessDialogState,
    result: ConfirmedResult | null,
    {
      isWanted = () => true,
      onShow,
    }: { isWanted?: () => boolean; onShow?: () => void } = {},
  ): Promise<ConfirmedResult | null> {
    return new Promise((resolve, reject) => {
      const show = () => {
        if (!isWanted()) {
          resolve(null);
          return;
        }
        // Supersede a diff still under review.
        take()?.resolve(null);
        entry = { resolve, reject, result, abandoned: false };
        emit(next);
        onShow?.();
      };
      if (isBusy()) {
        waiting.push(show);
      } else {
        show();
      }
    });
  }

  /**
   * Call when an action starts; the returned check says whether the person is
   * still on that page, so a late answer does not pull them off a new one.
   */
  function trackPage(): () => boolean {
    const startedAt = navigations;
    return () => navigations === startedAt;
  }

  async function run<R extends ConfirmedResult>(
    options: ConfirmedSubmit<R>,
  ): Promise<R | null> {
    // A new run supersedes a diff still open from the previous one.
    if (state?.phase === "review") {
      close(null);
    }
    const isStillHere = trackPage();
    latestRun += 1;
    const thisRun = latestRun;
    const preview = await options.preview();
    if (!previewHasChanges(preview)) {
      const result = await options.commit({});
      for (const note of preview.notes ?? []) {
        warn(note);
      }
      if (!executionsNeedAttention(result.executions ?? [])) {
        return result;
      }
      // Already committed, so shown wherever the person is by now.
      const content = resultsContent(preview, result, options.byMember);
      return (await open(content, result, {
        onShow: () => {
          if (isStillHere()) {
            options.onResults?.(result);
          }
        },
      })) as R | null;
    }
    return (await open(
      {
        phase: "review",
        preview,
        apply: defaultApply(preview),
        options: options as unknown as ConfirmedSubmit<ConfirmedResult>,
      },
      null,
      {
        // A slow preview must not replace the diff of a newer change.
        isWanted: () => isStillHere() && latestRun === thisRun,
      },
    )) as R | null;
  }

  /** Shows the results of an action committed elsewhere (deletions). */
  async function showResults(content: ResultsContent): Promise<void> {
    await open({ phase: "results", ...content }, null);
  }

  async function confirm(approved: AccessApprovals) {
    const reviewed = state;
    const current = entry;
    if (reviewed?.phase !== "review" || current === null) {
      return;
    }
    const { options, preview } = reviewed;
    emit({ ...reviewed, phase: "committing" });
    let result: ConfirmedResult;
    try {
      result = await options.commit(approved);
    } catch (error) {
      // The caller of `run` handles these; throwing here would be unhandled.
      // Without its page there is no dialog to go back to either.
      if (
        isRedirectError(error) ||
        isRoleAuthorityError(error) ||
        current.abandoned
      ) {
        fail(error);
        return;
      }
      showError(error);
      let next = preview;
      if (refusalMessage(error) === STALE_PREVIEW_MESSAGE) {
        // Show the new diff right away instead of making the user start over.
        try {
          next = await options.preview();
        } catch (previewError) {
          showError(previewError);
        }
      }
      // Re-read: the person may have left while the new diff was loading.
      if (hasLeft(current)) {
        close(null);
        return;
      }
      emit({
        ...reviewed,
        preview: next,
        apply: next === preview ? reviewed.apply : defaultApply(next),
      });
      return;
    }
    if (!executionsNeedAttention(result.executions ?? [])) {
      close(result);
      return;
    }
    current.result = result;
    emit(resultsContent(preview, result, options.byMember));
    if (!hasLeft(current)) {
      options.onResults?.(result);
    }
  }

  return {
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getState: () => state,
    run,
    trackPage,
    showResults,
    confirm,
    setApply: (provider: AccessProviderKey, apply: boolean) => {
      if (state?.phase === "review") {
        emit({ ...state, apply: { ...state.apply, [provider]: apply } });
      }
    },
    /** „Anuluj", „Gotowe", Escape or a click outside. */
    dismiss: () => {
      if (state !== null && state.phase !== "committing") {
        close(entry?.result ?? null);
      }
    },
    /**
     * The person moved to another page: drop a diff they left behind, keep
     * results they have not dismissed.
     */
    navigated: () => {
      navigations += 1;
      if (state?.phase === "review") {
        close(null);
      } else if (state?.phase === "committing" && entry !== null) {
        entry.abandoned = true;
      }
    },
  };
}

export type AccessDialogStore = ReturnType<typeof createAccessDialogStore>;
