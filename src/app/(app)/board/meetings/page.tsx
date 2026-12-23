import { BarChart3, Plus } from "lucide-react";
import Link from "next/link";
import { Suspense } from "react";

import { MeetingsBrowser } from "@/components/meetings/meetings-browser";
import { Button } from "@/components/ui/button";
import { getMeetingsPageAccess } from "@/lib/meetings/page-actor";
import { listMeetings } from "@/lib/meetings/queries";

export default async function MeetingsPage() {
  const { actor, canRead, canWrite } = await getMeetingsPageAccess();
  if (actor === null || !canRead) {
    return (
      <p className="text-muted-foreground">Brak dostępu do spotkań zarządu.</p>
    );
  }
  const meetings = await listMeetings(actor);

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold">Spotkania zarządu</h1>
          <p className="text-muted-foreground text-sm">
            Agendy, obecność, decyzje i zadania ze spotkań.
          </p>
        </div>
        <div className="flex flex-col gap-2 min-[360px]:flex-row">
          <Button asChild variant="outline">
            <Link href="/board/meetings/report">
              <BarChart3 data-icon="inline-start" />
              Raport
            </Link>
          </Button>
          {canWrite ? (
            <Button asChild>
              <Link href="/board/meetings/new">
                <Plus data-icon="inline-start" />
                Dodaj spotkanie
              </Link>
            </Button>
          ) : null}
        </div>
      </div>
      <Suspense fallback={null}>
        <MeetingsBrowser meetings={meetings} />
      </Suspense>
    </div>
  );
}
