import type { SubmitEvent } from "react";
import type {
  FieldValues,
  SubmitErrorHandler,
  SubmitHandler,
  UseFormReturn,
} from "react-hook-form";
import { toast } from "sonner";

import { isRedirectError } from "@/lib/redirect-error";
import { showActionError } from "@/lib/show-action-error";

export interface FormValidationIssue {
  path: string;
  message: string;
}

/** Includes both resolver array errors (`emails.message`) and RHF array roots. */
export function getFormValidationIssues(
  errors: unknown,
): FormValidationIssue[] {
  const issues: FormValidationIssue[] = [];
  function visit(value: unknown, path: string[]) {
    if (value === null || typeof value !== "object") {
      return;
    }
    if ("message" in value && typeof value.message === "string") {
      issues.push({ path: path.join("."), message: value.message });
    }
    for (const [key, nested] of Object.entries(value)) {
      // A ref can contain a DOM tree (including cycles), not validation errors.
      if (!["message", "type", "types", "ref"].includes(key)) {
        visit(nested, key === "root" ? path : [...path, key]);
      }
    }
  }
  visit(errors, []);
  return issues;
}

function focusInvalidField(
  element: HTMLFormElement,
  issues: FormValidationIssue[],
) {
  const controls = [
    ...element.querySelectorAll<HTMLElement>(
      'input:not([type="hidden"]), textarea, select, button, [tabindex]',
    ),
  ].filter(
    (control) =>
      !control.matches(":disabled, [aria-disabled=true], [tabindex='-1']") &&
      control.getClientRects().length > 0,
  );
  const first = issues
    .flatMap(({ path }) =>
      controls.filter(
        (control) =>
          control.getAttribute("name") === path || control.id === path,
      ),
    )
    .at(0);
  const target =
    first ??
    controls.find(
      (control) =>
        control.getAttribute("aria-invalid") === "true" ||
        control.closest('[data-invalid="true"]') !== null,
    );
  target?.focus();
  target?.scrollIntoView({ block: "center", behavior: "smooth" });
}

/** One submit path for validation feedback, portal forms and rejected actions. */
export function handleFormSubmit<
  TValues extends FieldValues,
  TOutput extends FieldValues,
>(
  form: Pick<UseFormReturn<TValues, unknown, TOutput>, "handleSubmit">,
  onValid: SubmitHandler<TOutput>,
  onInvalid?: SubmitErrorHandler<TValues>,
): (event: SubmitEvent<HTMLFormElement>) => void {
  return (event) => {
    // Dialogs rendered in a portal can still be descendants in React's tree.
    event.stopPropagation();
    const element = event.currentTarget;
    void form
      .handleSubmit(onValid, async (errors, submitEvent) => {
        const issues = getFormValidationIssues(errors);
        const messages = [...new Set(issues.map(({ message }) => message))];
        toast.error("Sprawdź formularz", {
          description:
            messages.slice(0, 3).join(" ") ||
            "Popraw zaznaczone pola i spróbuj ponownie.",
        });
        await onInvalid?.(errors, submitEvent);
        // Wait for Field/aria-invalid to render, including custom select triggers.
        setTimeout(() => {
          if (element.isConnected) {
            focusInvalidField(element, issues);
          }
        }, 0);
      })(event)
      .catch((error: unknown) => {
        // Next handles redirect control flow via its own rejection listener.
        if (isRedirectError(error)) {
          throw error;
        }
        showActionError(error);
      });
  };
}
