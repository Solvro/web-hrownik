import { RelativeTime } from "@/components/relative-time";
import { Badge } from "@/components/ui/badge";
import type {
  PublicationPreview,
  PublicationRecord,
} from "@/lib/publishing/publications";

const stateLabels: Record<PublicationPreview["state"], string> = {
  changes: "Są zmiany do opublikowania",
  unchanged: "Aktualne",
  no_markers: "Brak znaczników",
  invalid: "Błędne znaczniki",
  error: "Błąd",
};

function stateVariant(state: PublicationPreview["state"]) {
  if (state === "invalid" || state === "error") {
    return "destructive";
  }
  return state === "no_markers" ? "outline" : "secondary";
}

/** State of one published file: markers, last update, last error. */
export function PublicationStatus({
  preview,
  record,
  stale,
}: {
  preview: PublicationPreview;
  record: PublicationRecord | null;
  stale: boolean;
}) {
  const problem = "message" in preview ? preview.message : null;
  const lastError = record?.lastError ?? null;
  return (
    <div className="space-y-1 text-sm">
      <div className="flex flex-wrap gap-1">
        {stale && preview.state !== "unchanged" ? (
          <Badge variant="outline" className="text-warning">
            Nieaktualne
          </Badge>
        ) : null}
        {stale && preview.state === "changes" ? null : (
          <Badge variant={stateVariant(preview.state)}>
            {stateLabels[preview.state]}
          </Badge>
        )}
      </div>
      {problem === null ? null : (
        <p className="text-muted-foreground">{problem}</p>
      )}
      {preview.notes.map((note) => (
        <p key={note} className="text-warning">
          {note}
        </p>
      ))}
      {typeof record?.contentHash === "string" ? (
        <p className="text-muted-foreground">
          Ostatnia aktualizacja: <RelativeTime date={record.updatedAt} />
          {record.lastUrl === null ? null : (
            <>
              {" · "}
              <a
                href={record.lastUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="text-foreground underline underline-offset-4"
              >
                {record.pullRequestNumber === null
                  ? "zobacz commit"
                  : `pull request #${String(record.pullRequestNumber)}`}
              </a>
            </>
          )}
        </p>
      ) : null}
      {typeof record?.removalProblem === "string" ? (
        <p className="text-destructive">{record.removalProblem}</p>
      ) : null}
      {lastError === null || lastError === problem ? null : (
        <p className="text-destructive">Ostatni błąd: {lastError}</p>
      )}
    </div>
  );
}
