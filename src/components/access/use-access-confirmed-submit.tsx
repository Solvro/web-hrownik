"use client";
import { useCallback, useEffect, useRef } from "react";

import { useAccessDialog } from "./access-dialog-provider";

/**
 * Two-step save for changes that affect platform access (PLAN.md „Cykl
 * życia członka"): previews the diff and, only when there is one, asks for
 * confirmation in a dialog with the `AccessDiffPanel`. Without a configured
 * platform or without operations it saves right away, like before. Results
 * that need attention (invite links, failures, queued work) are shown
 * before `run` resolves.
 *
 * `run` resolves with the action's result, or `null` when cancelled; it
 * rejects with the action's error (show it with `showActionError`). It does
 * so even when the calling component is gone by then, so check `isOnScreen`
 * before navigating: the person may have moved on behind the results.
 */
export function useAccessConfirmedSubmit() {
  // `AccessDialogProvider` renders the dialog, not the caller.
  const { run } = useAccessDialog();
  const onScreen = useRef(false);
  useEffect(() => {
    onScreen.current = true;
    return () => {
      onScreen.current = false;
    };
  }, []);
  const isOnScreen = useCallback(() => onScreen.current, []);
  return { run, isOnScreen };
}
