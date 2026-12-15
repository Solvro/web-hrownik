"use client";

import type { ReactElement } from "react";

import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import type { OperationDecision } from "@/lib/authorization/decisions";

/** Explains a disabled control without deciding permissions or disabling descendants. */
export function DisabledReason({
  decision = {
    allowed: false,
    reason: "Odśwież stronę, aby sprawdzić dostępne operacje.",
  },
  children,
}: {
  decision?: OperationDecision;
  children: ReactElement;
}) {
  if (decision.allowed) {
    return children;
  }
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span role="group" tabIndex={0} aria-label={decision.reason}>
          {children}
        </span>
      </TooltipTrigger>
      <TooltipContent>{decision.reason}</TooltipContent>
    </Tooltip>
  );
}
