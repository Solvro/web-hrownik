"use client";

import { CalendarX2 } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useMemo } from "react";

import { ListFilters } from "@/components/list-filters";
import { ListPagination } from "@/components/list-pagination";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { toClubFormDate } from "@/lib/form-dates";
import { formatMeetingDateTime } from "@/lib/meetings/datetime";
import type { MeetingStatus, MeetingType } from "@/lib/meetings/labels";
import {
  MEETING_STATUSES,
  MEETING_TYPES,
  meetingStatusLabels,
  meetingTypeLabels,
} from "@/lib/meetings/labels";
import { sortMeetings } from "@/lib/meetings/sort";

export interface MeetingRow {
  id: string;
  title: string;
  type: MeetingType;
  status: MeetingStatus;
  scheduledAt: Date | string;
  attendeeCount: number;
  presentCount: number;
  openActionItemCount: number;
}

const PAGE_SIZE = 15;

export function MeetingStatusBadge({ status }: { status: MeetingStatus }) {
  return (
    <Badge
      variant={
        status === "cancelled"
          ? "destructive"
          : status === "planned"
            ? "default"
            : "secondary"
      }
    >
      {meetingStatusLabels[status]}
    </Badge>
  );
}

export function MeetingsBrowser({ meetings }: { meetings: MeetingRow[] }) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParameters = useSearchParams();
  const query = searchParameters.get("q") ?? "";
  const type = searchParameters.get("type") ?? "all";
  const status = searchParameters.get("status") ?? "all";
  const startDate = searchParameters.get("startDate") ?? "";
  const endDate = searchParameters.get("endDate") ?? "";
  const page = Math.max(1, Number(searchParameters.get("page") ?? 1) || 1);

  function update(updates: Record<string, string>) {
    const parameters = new URLSearchParams(searchParameters.toString());
    for (const [key, value] of Object.entries(updates)) {
      if (
        value === "" ||
        value === "all" ||
        (key === "page" && value === "1")
      ) {
        parameters.delete(key);
      } else {
        parameters.set(key, value);
      }
    }
    router.replace(
      parameters.size === 0 ? pathname : `${pathname}?${parameters.toString()}`,
      { scroll: false },
    );
  }

  const filtered = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    const rows = meetings
      .map((meeting) => ({
        ...meeting,
        scheduledAt: new Date(meeting.scheduledAt),
      }))
      .filter((meeting) => {
        const day = toClubFormDate(meeting.scheduledAt);
        return (
          (type === "all" || meeting.type === type) &&
          (status === "all" || meeting.status === status) &&
          (startDate === "" || day >= startDate) &&
          (endDate === "" || day <= endDate) &&
          (normalized === "" ||
            meeting.title.toLowerCase().includes(normalized))
        );
      });
    return sortMeetings(rows, new Date());
  }, [meetings, query, type, status, startDate, endDate]);

  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const currentPage = Math.min(page, pageCount);
  const visible = filtered.slice(
    (currentPage - 1) * PAGE_SIZE,
    currentPage * PAGE_SIZE,
  );

  return (
    <div className="flex flex-col gap-3">
      <ListFilters
        query={query}
        onQueryChange={(value) => {
          update({ q: value, page: "1" });
        }}
        queryPlaceholder="Szukaj po tytule…"
        selects={[
          {
            value: type,
            onValueChange: (value) => {
              update({ type: value, page: "1" });
            },
            placeholder: "Rodzaj",
            options: [
              { value: "all", label: "Wszystkie rodzaje" },
              ...MEETING_TYPES.map((value) => ({
                value,
                label: meetingTypeLabels[value],
              })),
            ],
          },
          {
            value: status,
            onValueChange: (value) => {
              update({ status: value, page: "1" });
            },
            placeholder: "Status",
            options: [
              { value: "all", label: "Wszystkie statusy" },
              ...MEETING_STATUSES.map((value) => ({
                value,
                label: meetingStatusLabels[value],
              })),
            ],
          },
        ]}
      >
        <div className="flex items-center gap-2">
          <Input
            type="date"
            aria-label="Od dnia"
            value={startDate}
            onChange={(event) => {
              update({ startDate: event.target.value, page: "1" });
            }}
            className="w-full sm:w-40"
          />
          <span className="text-muted-foreground text-sm">–</span>
          <Input
            type="date"
            aria-label="Do dnia"
            value={endDate}
            onChange={(event) => {
              update({ endDate: event.target.value, page: "1" });
            }}
            className="w-full sm:w-40"
          />
        </div>
      </ListFilters>

      {visible.length === 0 ? (
        <div className="text-muted-foreground flex flex-col items-center gap-2 rounded-xl border border-dashed p-10 text-center text-sm">
          <CalendarX2 className="size-6" aria-hidden="true" />
          {meetings.length === 0
            ? "Nie ma jeszcze żadnych spotkań. Dodaj pierwsze."
            : "Żadne spotkanie nie pasuje do filtrów."}
        </div>
      ) : (
        <ul className="space-y-2">
          {visible.map((meeting) => (
            <li key={meeting.id}>
              <Link
                href={`/board/meetings/${meeting.id}`}
                className="hover:bg-muted/50 block rounded-xl border p-4 transition-colors"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium wrap-break-word">
                    {meeting.title}
                  </span>
                  <MeetingStatusBadge status={meeting.status} />
                  <Badge variant="outline">
                    {meetingTypeLabels[meeting.type]}
                  </Badge>
                </div>
                <div className="text-muted-foreground mt-1 flex flex-wrap gap-x-4 gap-y-1 text-sm">
                  <span>{formatMeetingDateTime(meeting.scheduledAt)}</span>
                  <span>
                    Obecni: {meeting.presentCount} z {meeting.attendeeCount}
                  </span>
                  {meeting.openActionItemCount > 0 ? (
                    <span>Otwarte zadania: {meeting.openActionItemCount}</span>
                  ) : null}
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}
      <ListPagination
        currentPage={currentPage}
        pageCount={pageCount}
        pageSize={PAGE_SIZE}
        total={filtered.length}
        noun="spotkanie"
        onPageChange={(next) => {
          update({ page: String(next) });
        }}
      />
    </div>
  );
}
