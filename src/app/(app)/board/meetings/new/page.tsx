import { MeetingForm } from "@/components/meetings/meeting-form";
import { toClubFormDate } from "@/lib/form-dates";
import { getMeetingsPageAccess } from "@/lib/meetings/page-actor";
import {
  listActiveBoardMemberIds,
  listPeopleForMeetings,
} from "@/lib/meetings/queries";

export default async function NewMeetingPage() {
  const { actor, canWrite } = await getMeetingsPageAccess();
  if (actor === null || !canWrite) {
    return (
      <p className="text-muted-foreground">
        Brak uprawnień do dodawania spotkań.
      </p>
    );
  }
  const [people, boardIds] = await Promise.all([
    listPeopleForMeetings(actor),
    listActiveBoardMemberIds(actor),
  ]);

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold">Nowe spotkanie</h1>
      <MeetingForm
        cancelHref="/board/meetings"
        people={people}
        defaultValues={{
          title: "",
          type: "board",
          status: "planned",
          date: toClubFormDate(new Date()),
          time: "18:00",
          summary: "",
          attendeeIds: boardIds.filter((id) =>
            people.some((person) => person.id === id),
          ),
        }}
      />
    </div>
  );
}
