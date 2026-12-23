"use client";

import { Eye, Upload } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Spinner } from "@/components/ui/spinner";
import type { DiffLine } from "@/lib/publishing/diff";
import type { PublishOutcome } from "@/lib/publishing/github-files";
import type { PublicationPreview } from "@/lib/publishing/publications";
import { showActionError } from "@/lib/show-action-error";
import { cn } from "@/lib/utils";

const lineStyles: Record<DiffLine["type"], { sign: string; style: string }> = {
  added: { sign: "+", style: "bg-success/15" },
  removed: { sign: "−", style: "bg-destructive/15" },
  same: { sign: " ", style: "text-muted-foreground" },
  skip: { sign: " ", style: "text-muted-foreground" },
};

const outcomeMessages: Record<PublishOutcome["status"], string> = {
  committed: "Zmiany zapisane w repozytorium",
  pull_request: "Zmiany czekają w pull requeście, bo gałąź jest chroniona",
  unchanged: "Plik jest już aktualny",
};

function Diff({ lines }: { lines: DiffLine[] }) {
  // The list never changes while shown, so the position identifies a line.
  const rows = lines.map((line, position) => ({
    ...line,
    key: String(position),
  }));
  return (
    <div className="max-h-[50vh] overflow-auto rounded-md border py-2 font-mono text-xs">
      {rows.map((line) => (
        <div
          key={line.key}
          className={cn("flex px-2", lineStyles[line.type].style)}
        >
          <span className="w-4 shrink-0 select-none">
            {lineStyles[line.type].sign}
          </span>
          <span className="min-w-0 break-words whitespace-pre-wrap">
            {line.type === "skip" ? "⋯" : line.text}
          </span>
        </div>
      ))}
    </div>
  );
}

function Body({ preview }: { preview: PublicationPreview }) {
  if (preview.state === "changes") {
    return <Diff lines={preview.diff} />;
  }
  return (
    <p className="text-sm">
      {preview.state === "unchanged"
        ? "Plik jest już aktualny, nie ma czego publikować."
        : preview.message}
    </p>
  );
}

/** Shows the exact change to a file and publishes it on request. */
export function PublicationDialog({
  target,
  preview,
  publish,
}: {
  /** The repository, for the dialog's title. */
  target: string;
  preview: () => Promise<PublicationPreview>;
  publish: (fingerprint: string) => Promise<PublishOutcome | null>;
}) {
  const router = useRouter();
  const [shown, setShown] = useState<PublicationPreview | null>(null);
  const [pending, setPending] = useState(false);

  async function open() {
    setPending(true);
    try {
      setShown(await preview());
    } catch (error) {
      showActionError(error);
    } finally {
      setPending(false);
    }
  }

  async function confirm(fingerprint: string) {
    setPending(true);
    try {
      const outcome = await publish(fingerprint);
      if (outcome !== null) {
        toast.success(outcomeMessages[outcome.status]);
      }
      setShown(null);
    } catch (error) {
      showActionError(error);
      setShown(null);
    } finally {
      setPending(false);
      router.refresh();
    }
  }

  return (
    <>
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={pending}
        onClick={() => void open()}
      >
        {pending && shown === null ? (
          <Spinner />
        ) : (
          <Eye data-icon="inline-start" />
        )}
        Podgląd zmian
      </Button>
      <Dialog
        open={shown !== null}
        onOpenChange={(isOpen) => {
          if (!isOpen && !pending) {
            setShown(null);
          }
        }}
      >
        <DialogContent className="sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle className="break-all">{target}</DialogTitle>
            <DialogDescription>
              {shown !== null && "path" in shown
                ? `Plik ${shown.path}`
                : "Podgląd zmian"}
            </DialogDescription>
          </DialogHeader>
          {shown === null ? null : (
            <div className="min-w-0 space-y-3">
              {shown.notes.map((note) => (
                <p key={note} className="text-warning text-sm">
                  {note}
                </p>
              ))}
              <Body preview={shown} />
            </div>
          )}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={pending}
              onClick={() => {
                setShown(null);
              }}
            >
              Zamknij
            </Button>
            {shown?.state === "changes" ? (
              <Button
                type="button"
                disabled={pending}
                onClick={() => void confirm(shown.fingerprint)}
              >
                {pending ? <Spinner /> : <Upload data-icon="inline-start" />}
                Opublikuj
              </Button>
            ) : null}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
