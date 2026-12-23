import { redirect } from "next/navigation";

import { executionsNeedAttention } from "./describe";
import type { BatchExecutionResult } from "./executor";

/** Returned instead of redirecting when the operator must see the results first. */
export interface CommittedWithRedirect {
  executions: BatchExecutionResult[];
  redirectTo: string;
}

/**
 * For actions that redirect on success (deleting a member, project, …):
 * redirects as before, unless platform operations failed, were queued or
 * produced an invite link — then the page shows the results and navigates
 * to `path` itself.
 */
export function redirectUnlessResultsMatter(
  path: string,
  executions: BatchExecutionResult[],
): CommittedWithRedirect {
  if (!executionsNeedAttention(executions)) {
    redirect(path);
  }
  return { executions, redirectTo: path };
}
