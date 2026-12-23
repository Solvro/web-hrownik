"use client";

import { deleteMeeting } from "@/actions/meetings";
import { DeleteButton } from "@/components/delete-button";

export function DeleteMeetingButton({
  meetingId,
  title,
}: {
  meetingId: string;
  title: string;
}) {
  return (
    <DeleteButton
      action={async () => deleteMeeting(meetingId)}
      confirmMessage={`Na pewno usunąć spotkanie „${title}” razem z agendą, obecnością i zadaniami? Tej operacji nie można cofnąć.`}
    >
      Usuń spotkanie
    </DeleteButton>
  );
}
