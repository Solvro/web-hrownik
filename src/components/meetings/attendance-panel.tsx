"use client";

import { Check, UserPlus, X } from "lucide-react";
import { useState } from "react";

import {
  addMeetingAttendees,
  removeMeetingAttendee,
  setMeetingPresence,
} from "@/actions/meetings";
import { MultiSelect } from "@/components/multi-select";
import { Button } from "@/components/ui/button";
import type { Presence } from "@/lib/meetings/labels";
import { PRESENCES, presenceLabels } from "@/lib/meetings/labels";
import { showActionError } from "@/lib/show-action-error";

export interface AttendeeRow {
  memberId: string;
  fullName: string;
  presence: Presence | null;
}

export function AttendancePanel({
  meetingId,
  attendees,
  candidates,
  canEdit,
}: {
  meetingId: string;
  attendees: AttendeeRow[];
  /** People who aren't on the list yet. */
  candidates: { id: string; fullName: string }[];
  canEdit: boolean;
}) {
  const [pending, setPending] = useState(false);
  const [toAdd, setToAdd] = useState<string[]>([]);

  async function run(action: () => Promise<void>) {
    setPending(true);
    try {
      await action();
    } catch (error) {
      showActionError(error);
    } finally {
      setPending(false);
    }
  }

  const unmarked = attendees.filter(({ presence }) => presence === null);

  return (
    <div className="space-y-3">
      {attendees.length === 0 ? (
        <p className="text-muted-foreground text-sm">
          Nie dodano jeszcze uczestników.
        </p>
      ) : (
        <ul className="divide-y rounded-md border">
          {attendees.map((attendee) => (
            <li
              key={attendee.memberId}
              className="flex flex-col gap-2 p-3 sm:flex-row sm:items-center sm:justify-between"
            >
              <span className="text-sm font-medium wrap-break-word">
                {attendee.fullName}
              </span>
              {canEdit ? (
                <div className="flex flex-wrap items-center gap-1.5">
                  {PRESENCES.map((presence) => {
                    const selected = attendee.presence === presence;
                    return (
                      <Button
                        key={presence}
                        type="button"
                        size="sm"
                        variant={selected ? "default" : "outline"}
                        aria-pressed={selected}
                        disabled={pending}
                        onClick={() =>
                          void run(async () =>
                            setMeetingPresence(meetingId, [
                              {
                                memberId: attendee.memberId,
                                presence: selected ? null : presence,
                              },
                            ]),
                          )
                        }
                      >
                        {selected ? <Check data-icon="inline-start" /> : null}
                        {presenceLabels[presence]}
                      </Button>
                    );
                  })}
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={pending}
                    aria-label={`Usuń z listy: ${attendee.fullName}`}
                    onClick={() =>
                      void run(async () =>
                        removeMeetingAttendee(meetingId, attendee.memberId),
                      )
                    }
                  >
                    <X />
                  </Button>
                </div>
              ) : (
                <span className="text-muted-foreground text-sm">
                  {attendee.presence === null
                    ? "Nie oznaczono"
                    : presenceLabels[attendee.presence]}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      {canEdit ? (
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          {unmarked.length > 0 ? (
            <Button
              type="button"
              variant="outline"
              disabled={pending}
              onClick={() =>
                void run(async () =>
                  setMeetingPresence(
                    meetingId,
                    unmarked.map(({ memberId }) => ({
                      memberId,
                      presence: "present" as const,
                    })),
                    { onlyUnmarked: true },
                  ),
                )
              }
            >
              <Check data-icon="inline-start" />
              Oznacz pozostałych jako obecnych ({unmarked.length})
            </Button>
          ) : null}
          <div className="flex min-w-0 flex-1 gap-2">
            <MultiSelect
              className="min-w-0 flex-1"
              aria-label="Dodaj uczestników"
              options={candidates.map(({ id, fullName }) => ({
                value: id,
                label: fullName,
              }))}
              value={toAdd}
              onChange={setToAdd}
              placeholder="Dodaj uczestników"
            />
            <Button
              type="button"
              disabled={pending || toAdd.length === 0}
              onClick={() =>
                void run(async () => {
                  await addMeetingAttendees(meetingId, toAdd);
                  setToAdd([]);
                })
              }
            >
              <UserPlus data-icon="inline-start" />
              Dodaj
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
