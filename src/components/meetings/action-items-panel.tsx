"use client";

import { deleteActionItem } from "@/actions/meetings";
import { DeleteButton } from "@/components/delete-button";
import { Badge } from "@/components/ui/badge";
import { formatMeetingDay, isActionItemOverdue } from "@/lib/meetings/datetime";
import type { ActionStatus } from "@/lib/meetings/labels";
import { actionStatusLabels } from "@/lib/meetings/labels";
import type { ActionItemFormValues } from "@/lib/schemas/meetings";

import { ActionItemDialog } from "./action-item-dialog";
import { ActionStatusButton } from "./action-status-button";

export interface ActionItemRow {
  id: string;
  title: string;
  description: string | null;
  dueAt: Date | null;
  status: ActionStatus;
  ownerName: string | null;
  agendaItemTitle: string | null;
  values: ActionItemFormValues;
}

export function ActionItemsPanel({
  meetingId,
  items,
  people,
  agendaItems,
  canEdit,
}: {
  meetingId: string;
  items: ActionItemRow[];
  people: { id: string; fullName: string }[];
  agendaItems: { id: string; title: string }[];
  canEdit: boolean;
}) {
  const now = new Date();
  return (
    <div className="space-y-3">
      {items.length === 0 ? (
        <p className="text-muted-foreground text-sm">
          Nie ma jeszcze żadnych zadań.
        </p>
      ) : (
        <ul className="space-y-2">
          {items.map((item) => {
            const overdue = isActionItemOverdue(item, now);
            return (
              <li
                key={item.id}
                className="space-y-2 rounded-md border p-3 text-sm"
              >
                <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={
                          item.status === "open"
                            ? "font-medium wrap-break-word"
                            : "text-muted-foreground font-medium wrap-break-word line-through"
                        }
                      >
                        {item.title}
                      </span>
                      <Badge
                        variant={
                          overdue
                            ? "destructive"
                            : item.status === "open"
                              ? "outline"
                              : "secondary"
                        }
                      >
                        {overdue
                          ? "po terminie"
                          : actionStatusLabels[item.status]}
                      </Badge>
                    </div>
                    <p className="text-muted-foreground">
                      {item.ownerName ?? "Bez osoby"}
                      {item.dueAt === null
                        ? ""
                        : ` · termin: ${formatMeetingDay(item.dueAt)}`}
                      {item.agendaItemTitle === null
                        ? ""
                        : ` · punkt: ${item.agendaItemTitle}`}
                    </p>
                  </div>
                  {canEdit ? (
                    <div className="flex flex-wrap gap-1.5">
                      {item.status === "cancelled" ? null : (
                        <ActionStatusButton
                          itemId={item.id}
                          done={item.status === "done"}
                        />
                      )}
                      <ActionItemDialog
                        meetingId={meetingId}
                        people={people}
                        agendaItems={agendaItems}
                        item={{ id: item.id, values: item.values }}
                      />
                      <DeleteButton
                        size="sm"
                        action={async () => deleteActionItem(item.id)}
                        confirmMessage={`Na pewno usunąć zadanie „${item.title}”?`}
                      >
                        Usuń
                      </DeleteButton>
                    </div>
                  ) : null}
                </div>
                {item.description === null ? null : (
                  <p className="text-muted-foreground whitespace-pre-wrap">
                    {item.description}
                  </p>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {canEdit ? (
        <ActionItemDialog
          meetingId={meetingId}
          people={people}
          agendaItems={agendaItems}
        />
      ) : null}
    </div>
  );
}
