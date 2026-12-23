import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { formatMeetingDay, isActionItemOverdue } from "@/lib/meetings/datetime";

import { ActionStatusButton } from "./action-status-button";

/** The person's own open action items; nothing else of the meeting. */
export function MyActionItemsCard({
  items,
}: {
  items: {
    id: string;
    title: string;
    description: string | null;
    dueAt: Date | null;
    status: string;
  }[];
}) {
  const now = new Date();
  return (
    <Card size="sm">
      <CardHeader>
        <CardTitle>Twoje zadania ze spotkań</CardTitle>
      </CardHeader>
      <CardContent>
        <ul className="space-y-2">
          {items.map((item) => (
            <li
              key={item.id}
              className="flex flex-col gap-2 rounded-md border p-3 text-sm sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium wrap-break-word">
                    {item.title}
                  </span>
                  {isActionItemOverdue(item, now) ? (
                    <Badge variant="destructive">po terminie</Badge>
                  ) : null}
                </div>
                {item.dueAt === null ? null : (
                  <p className="text-muted-foreground">
                    Termin: {formatMeetingDay(item.dueAt)}
                  </p>
                )}
                {item.description === null ? null : (
                  <p className="text-muted-foreground whitespace-pre-wrap">
                    {item.description}
                  </p>
                )}
              </div>
              <ActionStatusButton itemId={item.id} done={false} />
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}
