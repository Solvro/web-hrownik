"use client";

import { useEffect, useRef } from "react";
import type { FieldValues, UseFormReturn } from "react-hook-form";

/**
 * Loads fresh server data into an open edit form once the page refreshes with
 * a new `version`. Unsaved edits and a running save are left alone: the save
 * then gets refused as outdated instead of quietly mixing old and new values.
 */
export function useSyncedDefaults<Input extends FieldValues, Output>(
  form: UseFormReturn<Input, unknown, Output>,
  defaultValues: Input | undefined,
  version: string | undefined,
): void {
  const applied = useRef(version);
  const { isDirty, isSubmitting } = form.formState;

  // Server data arrives as props, not from an event a parent could handle.
  /* eslint-disable react-you-might-not-need-an-effect/no-event-handler */
  useEffect(() => {
    if (
      defaultValues === undefined ||
      applied.current === version ||
      isDirty ||
      isSubmitting
    ) {
      return;
    }
    applied.current = version;
    form.reset(defaultValues);
  }, [form, defaultValues, version, isDirty, isSubmitting]);
  /* eslint-enable react-you-might-not-need-an-effect/no-event-handler */
}
