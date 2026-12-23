import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { formatMeetingDay } from "@/lib/meetings/datetime";
import type { MeetingType, Presence } from "@/lib/meetings/labels";
import { meetingTypeLabels, presenceLabels } from "@/lib/meetings/labels";

export function MemberAttendanceCard({
  rows,
}: {
  rows: {
    meetingId: string;
    title: string;
    type: MeetingType;
    scheduledAt: Date;
    presence: Presence | null;
  }[];
}) {
  return (
    <Card size="sm">
      <CardHeader>
        <CardTitle>Obecność na spotkaniach</CardTitle>
      </CardHeader>
      <CardContent>
        {rows.length === 0 ? (
          <p className="text-muted-foreground text-sm">
            Brak oznaczonej obecności.
          </p>
        ) : (
          <ul className="space-y-2">
            {rows.map((row) => (
              <li
                key={row.meetingId}
                className="flex flex-col gap-1 rounded-md border p-3 text-sm sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0">
                  <div className="font-medium wrap-break-word">{row.title}</div>
                  <div className="text-muted-foreground">
                    {meetingTypeLabels[row.type]} ·{" "}
                    {formatMeetingDay(row.scheduledAt)}
                  </div>
                </div>
                {row.presence === null ? null : (
                  <Badge
                    variant={row.presence === "present" ? "default" : "outline"}
                  >
                    {presenceLabels[row.presence]}
                  </Badge>
                )}
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
