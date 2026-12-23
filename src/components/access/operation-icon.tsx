import { MailPlus, Pencil, Plus, Trash2, X } from "lucide-react";

import { isDestructiveOperation } from "@/lib/access/describe";
import type { PlannedOperation } from "@/lib/access/types";

export function OperationIcon({ operation }: { operation: PlannedOperation }) {
  const Icon =
    operation.kind === "cancel_invite"
      ? X
      : isDestructiveOperation(operation)
        ? Trash2
        : operation.kind === "invite"
          ? MailPlus
          : operation.kind === "set_level" ||
              (operation.kind === "set_target_permission" &&
                operation.previousLevel !== null)
            ? Pencil
            : Plus;
  return <Icon aria-hidden="true" data-icon="inline-start" />;
}
