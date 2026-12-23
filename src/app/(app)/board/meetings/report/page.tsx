import { asc, desc } from "drizzle-orm";
import Link from "next/link";

import { ReportFilters } from "@/components/meetings/report-filters";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { db } from "@/db";
import { boardTerm } from "@/db/schema/boards";
import { parseFormDate } from "@/lib/form-dates";
import { formatMeetingDay, isActionItemOverdue } from "@/lib/meetings/datetime";
import { MEETING_TYPES, meetingTypeLabels } from "@/lib/meetings/labels";
import { getMeetingsPageAccess } from "@/lib/meetings/page-actor";
import { getMeetingsReport } from "@/lib/meetings/queries";
import type { AttendanceCounts } from "@/lib/meetings/report";
import { attendanceRate, periodBounds } from "@/lib/meetings/report";
import { declineNumeric } from "@/lib/polish";

function Cell({ counts }: { counts: AttendanceCounts }) {
  if (counts.invited === 0) {
    return <span className="text-muted-foreground">—</span>;
  }
  const rate = attendanceRate(counts);
  return (
    <span
      title={`obecny: ${counts.present}, nieobecny: ${counts.absent}, usprawiedliwiony: ${counts.excused}, z ${declineNumeric(counts.invited, "spotkanie", true)}`}
    >
      {counts.present}/{counts.invited}
      {rate === null ? null : (
        <span className="text-muted-foreground">
          {" "}
          ({Math.round(rate * 100)}%)
        </span>
      )}
    </span>
  );
}

export default async function MeetingsReportPage({
  searchParams,
}: {
  searchParams: Promise<{
    term?: string;
    startDate?: string;
    endDate?: string;
  }>;
}) {
  const { actor, canRead } = await getMeetingsPageAccess();
  if (actor === null || !canRead) {
    return (
      <p className="text-muted-foreground">Brak dostępu do spotkań zarządu.</p>
    );
  }
  const query = await searchParams;
  const [terms, settings] = await Promise.all([
    db.query.boardTerm.findMany({
      orderBy: [desc(boardTerm.startsAt), asc(boardTerm.name)],
    }),
    db.query.boardSettings.findFirst(),
  ]);
  const selected =
    query.term === "custom"
      ? "custom"
      : (terms.find(({ id }) => id === query.term)?.id ??
        settings?.activeBoardTermId ??
        "custom");
  const startDate = query.startDate ?? "";
  const endDate = query.endDate ?? "";
  const chosenTerm = terms.find(({ id }) => id === selected);
  const period =
    chosenTerm === undefined
      ? periodBounds(
          parseFormDate(startDate || undefined),
          parseFormDate(endDate || undefined),
        )
      : periodBounds(chosenTerm.startsAt, chosenTerm.endsAt);
  const report = await getMeetingsReport(actor, period);
  const now = new Date();

  return (
    <div className="max-w-6xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Raport ze spotkań</h1>
        <p className="text-muted-foreground text-sm">
          Spotkania odwołane nie są liczone.{" "}
          {chosenTerm?.startsAt != null || chosenTerm?.endsAt != null
            ? `Okres: ${chosenTerm.startsAt === null ? "od początku" : formatMeetingDay(chosenTerm.startsAt)} – ${chosenTerm.endsAt === null ? "bez końca" : formatMeetingDay(chosenTerm.endsAt)}.`
            : chosenTerm === undefined
              ? ""
              : "Ta kadencja nie ma dat, więc raport obejmuje wszystkie spotkania."}
        </p>
      </div>
      <ReportFilters
        terms={terms.map(({ id, name }) => ({ id, name }))}
        term={selected}
        startDate={startDate}
        endDate={endDate}
      />

      <Card size="sm">
        <CardHeader>
          <CardTitle>
            Frekwencja ({declineNumeric(report.meetingCount, "spotkanie")})
          </CardTitle>
        </CardHeader>
        <CardContent>
          {report.attendance.length === 0 ? (
            <p className="text-muted-foreground text-sm">
              Brak danych o obecności w tym okresie.
            </p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Osoba</TableHead>
                  {MEETING_TYPES.map((type) => (
                    <TableHead key={type}>{meetingTypeLabels[type]}</TableHead>
                  ))}
                  <TableHead>Razem</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {report.attendance.map((person) => (
                  <TableRow key={person.memberId}>
                    <TableCell>
                      <Link
                        href={`/members/${person.memberId}`}
                        className="hover:underline"
                      >
                        {person.memberName}
                      </Link>
                    </TableCell>
                    {MEETING_TYPES.map((type) => (
                      <TableCell key={type}>
                        <Cell counts={person.byType[type]} />
                      </TableCell>
                    ))}
                    <TableCell className="font-medium">
                      <Cell counts={person.total} />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
          <p className="text-muted-foreground mt-2 text-xs">
            Obecności / spotkania, na których osoba była na liście. W nawiasie:
            odsetek spośród oznaczonych.
          </p>
        </CardContent>
      </Card>

      <Card size="sm">
        <CardHeader>
          <CardTitle>Otwarte zadania ({report.actionItems.length})</CardTitle>
        </CardHeader>
        <CardContent>
          {report.actionItems.length === 0 ? (
            <p className="text-muted-foreground text-sm">
              Wszystkie zadania są zamknięte.
            </p>
          ) : (
            <ul className="space-y-2">
              {report.actionItems.map((item) => (
                <li key={item.id} className="rounded-md border p-3 text-sm">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium wrap-break-word">
                      {item.title}
                    </span>
                    {isActionItemOverdue(item, now) ? (
                      <Badge variant="destructive">po terminie</Badge>
                    ) : null}
                  </div>
                  <p className="text-muted-foreground">
                    {item.ownerName ?? "Bez osoby"}
                    {item.dueAt === null
                      ? ""
                      : ` · termin: ${formatMeetingDay(item.dueAt)}`}{" "}
                    ·{" "}
                    <Link
                      href={`/board/meetings/${item.meetingId}`}
                      className="hover:underline"
                    >
                      {item.meetingTitle}
                    </Link>
                  </p>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      <Card size="sm">
        <CardHeader>
          <CardTitle>
            Decyzje wymagające dalszych działań ({report.followUps.length})
          </CardTitle>
        </CardHeader>
        <CardContent>
          {report.followUps.length === 0 ? (
            <p className="text-muted-foreground text-sm">
              Żadna decyzja nie czeka na dalsze działania.
            </p>
          ) : (
            <ul className="space-y-2">
              {report.followUps.map((item) => (
                <li key={item.id} className="rounded-md border p-3 text-sm">
                  <span className="font-medium wrap-break-word">
                    {item.title}
                  </span>
                  {item.decisionNotes === null ? null : (
                    <p className="whitespace-pre-wrap">{item.decisionNotes}</p>
                  )}
                  <p className="text-muted-foreground">
                    <Link
                      href={`/board/meetings/${item.meetingId}`}
                      className="hover:underline"
                    >
                      {item.meetingTitle}
                    </Link>{" "}
                    · {formatMeetingDay(item.scheduledAt)}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
