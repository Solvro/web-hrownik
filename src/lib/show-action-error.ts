import { toast } from "sonner";

import { describeActionError } from "@/lib/action-error";

/** Shows a caught action error as a toast with a friendly, non-technical message. */
export function showActionError(error: unknown): void {
  const { title, description } = describeActionError(error);
  console.error(error);
  toast.error(title, { description });
}
