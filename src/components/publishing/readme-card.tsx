import { Suspense } from "react";

import {
  previewReadmePublication,
  publishReadmeSection,
} from "@/actions/publishing";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { loadActor } from "@/lib/actor";
import { isGithubConfigured } from "@/lib/integrations/github";
import { endMarker, startMarker } from "@/lib/publishing/markers";
import { TEAM_BLOCK, loadReadmeRepositories } from "@/lib/publishing/readme";

import { AutoUpdateSwitch } from "./auto-update-switch";
import { MarkerSnippet } from "./marker-snippet";
import { PublicationDialog } from "./publication-dialog";
import { PublicationStatus } from "./publication-status";

const snippet = `${startMarker(TEAM_BLOCK)}\n${endMarker(TEAM_BLOCK)}`;

async function Repositories({
  memberId,
  projectId,
}: {
  memberId: string;
  projectId: string;
}) {
  let repositories;
  try {
    repositories = await loadReadmeRepositories(
      await loadActor(memberId, "ui"),
      projectId,
    );
  } catch (error) {
    console.warn("[publishing] README card failed", error);
    return (
      <p className="text-muted-foreground text-sm">
        Nie udało się połączyć z GitHubem. Odśwież stronę za chwilę.
      </p>
    );
  }
  if (repositories.length === 0) {
    return (
      <p className="text-muted-foreground text-sm">
        Ten projekt nie ma jeszcze repozytoriów.
      </p>
    );
  }
  return (
    <ul className="space-y-2">
      {repositories.map((repository) => (
        <li
          key={repository.id}
          className="flex flex-col gap-2 rounded-md border p-3 sm:flex-row sm:items-start sm:justify-between"
        >
          <div className="min-w-0 space-y-1">
            <p className="text-sm font-medium break-all">
              {repository.fullName}
            </p>
            <PublicationStatus
              preview={repository.preview}
              record={repository.record}
              stale={repository.stale}
            />
          </div>
          {repository.preview.state === "changes" ||
          repository.preview.state === "unchanged" ? (
            <PublicationDialog
              target={repository.fullName}
              preview={previewReadmePublication.bind(null, repository.id)}
              publish={publishReadmeSection.bind(null, repository.id)}
            />
          ) : null}
        </li>
      ))}
    </ul>
  );
}

/** For people who manage the project. */
export function ReadmeCard({
  memberId,
  projectId,
  autoUpdate,
}: {
  memberId: string;
  projectId: string;
  autoUpdate: boolean;
}) {
  if (!isGithubConfigured()) {
    return null;
  }
  return (
    <Card size="sm">
      <CardHeader>
        <CardTitle>README</CardTitle>
        <CardDescription>
          Wklej te dwa znaczniki do README repozytorium, a HRownik wpisze między
          nie aktualny zespół. Reszty pliku nie zmieni.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <MarkerSnippet markers={snippet} />
        <AutoUpdateSwitch projectId={projectId} enabled={autoUpdate} />
        <Suspense fallback={<Skeleton className="h-20 w-full" />}>
          <Repositories memberId={memberId} projectId={projectId} />
        </Suspense>
      </CardContent>
    </Card>
  );
}
