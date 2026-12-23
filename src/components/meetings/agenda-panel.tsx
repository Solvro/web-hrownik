"use client";

import { ArrowDown, ArrowUp, Flag } from "lucide-react";
import { useState } from "react";

import { deleteAgendaItem, moveAgendaItem } from "@/actions/meetings";
import { DeleteButton } from "@/components/delete-button";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { AgendaItemFormValues } from "@/lib/schemas/meetings";
import { showActionError } from "@/lib/show-action-error";

import { AgendaItemDialog } from "./agenda-item-dialog";

export interface AgendaRow {
  id: string;
  title: string;
  description: string | null;
  decisionNotes: string | null;
  needsFollowUp: boolean;
  ownerName: string | null;
  values: AgendaItemFormValues;
}

export function AgendaPanel({
  meetingId,
  items,
  people,
  canEdit,
}: {
  meetingId: string;
  items: AgendaRow[];
  people: { id: string; fullName: string }[];
  canEdit: boolean;
}) {
  const [pending, setPending] = useState(false);

  async function move(id: string, direction: "up" | "down") {
    setPending(true);
    try {
      await moveAgendaItem(id, direction);
    } catch (error) {
      showActionError(error);
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="space-y-3">
      {items.length === 0 ? (
        <p className="text-muted-foreground text-sm">
          Agenda jest jeszcze pusta.
        </p>
      ) : (
        <ol className="space-y-2">
          {items.map((item, index) => (
            <li
              key={item.id}
              className="space-y-2 rounded-md border p-3 text-sm"
            >
              <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-muted-foreground tabular-nums">
                      {index + 1}.
                    </span>
                    <span className="font-medium wrap-break-word">
                      {item.title}
                    </span>
                    {item.needsFollowUp ? (
                      <Badge variant="destructive">
                        <Flag data-icon="inline-start" />
                        wymaga działań
                      </Badge>
                    ) : null}
                  </div>
                  {item.ownerName === null ? null : (
                    <p className="text-muted-foreground">
                      Prowadzi: {item.ownerName}
                    </p>
                  )}
                </div>
                {canEdit ? (
                  <div className="flex flex-wrap gap-1.5">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={pending || index === 0}
                      aria-label={`Przesuń wyżej: ${item.title}`}
                      onClick={() => void move(item.id, "up")}
                    >
                      <ArrowUp />
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={pending || index === items.length - 1}
                      aria-label={`Przesuń niżej: ${item.title}`}
                      onClick={() => void move(item.id, "down")}
                    >
                      <ArrowDown />
                    </Button>
                    <AgendaItemDialog
                      meetingId={meetingId}
                      people={people}
                      item={{ id: item.id, values: item.values }}
                    />
                    <DeleteButton
                      size="sm"
                      action={async () => deleteAgendaItem(item.id)}
                      confirmMessage={`Na pewno usunąć punkt „${item.title}”?`}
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
              {item.decisionNotes === null ? null : (
                <div className="bg-muted/50 rounded-md p-2">
                  <p className="text-xs font-medium">Decyzje i ustalenia</p>
                  <p className="whitespace-pre-wrap">{item.decisionNotes}</p>
                </div>
              )}
            </li>
          ))}
        </ol>
      )}
      {canEdit ? (
        <AgendaItemDialog meetingId={meetingId} people={people} />
      ) : null}
    </div>
  );
}
