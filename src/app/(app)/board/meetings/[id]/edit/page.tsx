import { notFound } from "next/navigation";

import { MeetingForm } from "@/components/meetings/meeting-form";
import { PageNavigation } from "@/components/page-navigation";
import { toClubDateTimeInput } from "@/lib/meetings/datetime";
import { isNotFound } from "@/lib/meetings/not-found";
import { getMeetingsPageAccess } from "@/lib/meetings/page-actor";
import { getMeetingDetail } from "@/lib/meetings/queries";

export default async function EditMeetingPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const { actor, canRead, canWrite } = await getMeetingsPageAccess();
  if (actor === null || !canRead || !canWrite) {
    return (
      <p className="text-muted-foreground">Brak uprawnień do edycji spotkań.</p>
    );
  }
  const meeting = await getMeetingDetail(actor, id).catch((error: unknown) => {
    if (isNotFound(error)) {
      notFound();
    }
    throw error;
  });
  const [date, time] = toClubDateTimeInput(meeting.scheduledAt).split("T");

  return (
    <div className="space-y-6">
      <PageNavigation
        items={[
          { href: "/board/meetings", label: "Spotkania zarządu" },
          { href: `/board/meetings/${id}`, label: meeting.title },
          { href: `/board/meetings/${id}/edit`, label: "Edycja" },
        ]}
      />
      <h1 className="text-2xl font-semibold">Edytuj spotkanie</h1>
      <MeetingForm
        meetingId={id}
        cancelHref={`/board/meetings/${id}`}
        defaultValues={{
          title: meeting.title,
          type: meeting.type,
          status: meeting.status,
          date,
          time,
          summary: meeting.summary ?? "",
          loadedUpdatedAt: meeting.updatedAt.toISOString(),
        }}
      />
    </div>
  );
}
