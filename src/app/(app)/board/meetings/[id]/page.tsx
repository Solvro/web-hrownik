import { Pencil } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";

import { ActionItemsPanel } from "@/components/meetings/action-items-panel";
import { AgendaPanel } from "@/components/meetings/agenda-panel";
import { AttendancePanel } from "@/components/meetings/attendance-panel";
import { DeleteMeetingButton } from "@/components/meetings/delete-meeting-button";
import { MeetingStatusBadge } from "@/components/meetings/meetings-browser";
import { PageNavigation } from "@/components/page-navigation";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { toOptionalFormDate } from "@/lib/form-dates";
import { formatMeetingDateTime } from "@/lib/meetings/datetime";
import { meetingTypeLabels } from "@/lib/meetings/labels";
import { isNotFound } from "@/lib/meetings/not-found";
import { getMeetingsPageAccess } from "@/lib/meetings/page-actor";
import {
  getMeetingDetail,
  listPeopleForMeetings,
} from "@/lib/meetings/queries";

export default async function MeetingPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const { actor, canRead, canWrite } = await getMeetingsPageAccess();
  if (actor === null || !canRead) {
    return (
      <p className="text-muted-foreground">Brak dostępu do spotkań zarządu.</p>
    );
  }
  const [meeting, allPeople] = await Promise.all([
    getMeetingDetail(actor, id).catch((error: unknown) => {
      if (isNotFound(error)) {
        notFound();
      }
      throw error;
    }),
    listPeopleForMeetings(actor),
  ]);

  const attendeeIds = new Set(
    meeting.attendees.map(({ memberId }) => memberId),
  );
  // Owners may have become inactive since; keep them selectable and visible.
  const people = new Map(allPeople.map((person) => [person.id, person]));
  for (const { member } of meeting.attendees) {
    people.set(member.id, member);
  }
  for (const item of [...meeting.agendaItems, ...meeting.actionItems]) {
    if (item.owner !== null) {
      people.set(item.owner.id, item.owner);
    }
  }
  const peopleOptions = [...people.values()].toSorted((a, b) =>
    a.fullName.localeCompare(b.fullName, "pl"),
  );
  const agendaTitles = new Map(
    meeting.agendaItems.map((item) => [item.id, item.title]),
  );

  return (
    <div className="max-w-5xl space-y-6">
      <PageNavigation
        items={[
          { href: "/board/meetings", label: "Spotkania zarządu" },
          { href: `/board/meetings/${id}`, label: meeting.title },
        ]}
      />
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-semibold wrap-break-word">
              {meeting.title}
            </h1>
            <MeetingStatusBadge status={meeting.status} />
            <Badge variant="outline">{meetingTypeLabels[meeting.type]}</Badge>
          </div>
          <p className="text-muted-foreground">
            {formatMeetingDateTime(meeting.scheduledAt)}
          </p>
        </div>
        {canWrite ? (
          <div className="flex flex-col gap-2 min-[360px]:flex-row">
            <Button asChild variant="outline">
              <Link href={`/board/meetings/${id}/edit`}>
                <Pencil aria-hidden="true" data-icon="inline-start" />
                Edytuj
              </Link>
            </Button>
            <DeleteMeetingButton meetingId={id} title={meeting.title} />
          </div>
        ) : null}
      </div>

      {meeting.summary === null ? null : (
        <Card size="sm">
          <CardHeader>
            <CardTitle>Podsumowanie i notatki</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-sm whitespace-pre-wrap">{meeting.summary}</p>
          </CardContent>
        </Card>
      )}

      <Card size="sm">
        <CardHeader>
          <CardTitle>Agenda</CardTitle>
        </CardHeader>
        <CardContent>
          <AgendaPanel
            meetingId={id}
            canEdit={canWrite}
            people={peopleOptions}
            items={meeting.agendaItems.map((item) => ({
              id: item.id,
              title: item.title,
              description: item.description,
              decisionNotes: item.decisionNotes,
              needsFollowUp: item.needsFollowUp,
              ownerName: item.owner?.fullName ?? null,
              values: {
                title: item.title,
                description: item.description ?? "",
                ownerMemberId: item.ownerMemberId ?? "",
                decisionNotes: item.decisionNotes ?? "",
                needsFollowUp: item.needsFollowUp,
                loadedUpdatedAt: item.updatedAt.toISOString(),
              },
            }))}
          />
        </CardContent>
      </Card>

      <Card size="sm">
        <CardHeader>
          <CardTitle>Obecność</CardTitle>
        </CardHeader>
        <CardContent>
          <AttendancePanel
            meetingId={id}
            canEdit={canWrite}
            attendees={meeting.attendees.map((attendee) => ({
              memberId: attendee.memberId,
              fullName: attendee.member.fullName,
              presence: attendee.presence,
            }))}
            candidates={allPeople.filter(
              (person) => !attendeeIds.has(person.id),
            )}
          />
        </CardContent>
      </Card>

      <Card size="sm">
        <CardHeader>
          <CardTitle>Zadania ze spotkania</CardTitle>
        </CardHeader>
        <CardContent>
          <ActionItemsPanel
            meetingId={id}
            canEdit={canWrite}
            people={peopleOptions}
            agendaItems={meeting.agendaItems.map(({ id: itemId, title }) => ({
              id: itemId,
              title,
            }))}
            items={meeting.actionItems.map((item) => ({
              id: item.id,
              title: item.title,
              description: item.description,
              dueAt: item.dueAt,
              status: item.status,
              ownerName: item.owner?.fullName ?? null,
              agendaItemTitle:
                item.agendaItemId === null
                  ? null
                  : (agendaTitles.get(item.agendaItemId) ?? null),
              values: {
                title: item.title,
                description: item.description ?? "",
                ownerMemberId: item.ownerMemberId ?? "",
                dueAt: toOptionalFormDate(item.dueAt) ?? "",
                status: item.status,
                agendaItemId: item.agendaItemId ?? "",
                loadedUpdatedAt: item.updatedAt.toISOString(),
              },
            }))}
          />
        </CardContent>
      </Card>
    </div>
  );
}
