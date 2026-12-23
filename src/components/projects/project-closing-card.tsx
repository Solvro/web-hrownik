"use client";
import { zodResolver } from "@hookform/resolvers/zod";
import { Check, ExternalLink, Send, Undo2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import type { ReactNode } from "react";
import { Controller, useForm } from "react-hook-form";

import {
  closeProjectReportTask,
  createProjectReportTask,
  reviewReport,
  setProjectClosingStep,
  startClosingProcedure,
  submitReport,
} from "@/actions/projects";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Textarea } from "@/components/ui/textarea";
import { handleFormSubmit } from "@/lib/form-submit";
import type { ReportReviewValues } from "@/lib/schemas/projects";
import { reportReviewSchema } from "@/lib/schemas/projects";
import { showActionError } from "@/lib/show-action-error";
import { cn } from "@/lib/utils";

/** Who did a step and when, already formatted. */
export type StepMark = string | null;

export interface ProjectClosingView {
  documentCreated: StepMark;
  reportFilled: StepMark;
  submitted: StepMark;
  review: "accepted" | "returned" | null;
  reviewed: StepMark;
  reviewComment: string | null;
  githubIssueUrl: string | null;
  githubIssueClosed: boolean;
  githubNotice: string | null;
}

/** Runs one server action at a time and reports its failure. */
function useAction() {
  const [pending, startTransition] = useTransition();
  const router = useRouter();
  function run(action: () => Promise<void>) {
    startTransition(async () => {
      try {
        await action();
      } catch (error) {
        showActionError(error);
        // A refusal usually means the page is out of date.
        router.refresh();
      }
    });
  }
  return { pending, run };
}

export function StartClosingButton({ projectId }: { projectId: string }) {
  const { pending, run } = useAction();
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      disabled={pending}
      className="text-muted-foreground"
      onClick={() => {
        run(async () => startClosingProcedure(projectId));
      }}
    >
      Rozpocznij procedurę zakończenia projektu
    </Button>
  );
}

function Step({
  number,
  title,
  done,
  mark,
  children,
}: {
  number: number;
  title: string;
  done: boolean;
  mark?: StepMark;
  children?: ReactNode;
}) {
  return (
    <li className="flex flex-col gap-2 rounded-md border p-3 text-sm sm:flex-row sm:items-center">
      <span
        className={cn(
          "flex size-6 shrink-0 items-center justify-center rounded-full border text-xs",
          done && "bg-primary text-primary-foreground border-primary",
        )}
      >
        {done ? <Check className="size-3.5" aria-label="Zrobione" /> : number}
      </span>
      <div className="min-w-0 flex-1">
        <p className="font-medium">{title}</p>
        {mark == null ? null : <p className="text-muted-foreground">{mark}</p>}
      </div>
      {children}
    </li>
  );
}

function ReturnDialog({ projectId }: { projectId: string }) {
  const [open, setOpen] = useState(false);
  const form = useForm<ReportReviewValues>({
    resolver: zodResolver(reportReviewSchema),
    defaultValues: { decision: "returned", comment: "" },
  });

  async function onSubmit(values: ReportReviewValues) {
    try {
      await reviewReport(projectId, values);
      setOpen(false);
      form.reset();
    } catch (error) {
      showActionError(error);
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button type="button" variant="outline">
          <Undo2 aria-hidden="true" data-icon="inline-start" />
          Odeślij do poprawy
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Odeślij sprawozdanie do poprawy</DialogTitle>
          <DialogDescription>
            Liderzy projektu zobaczą Twój komentarz na stronie projektu.
          </DialogDescription>
        </DialogHeader>
        <form
          onSubmit={handleFormSubmit(form, onSubmit)}
          noValidate
          className="space-y-4"
        >
          <Controller
            name="comment"
            control={form.control}
            render={({ field, fieldState }) => (
              <Field data-invalid={fieldState.invalid}>
                <FieldLabel htmlFor={field.name}>Co poprawić?</FieldLabel>
                <Textarea
                  {...field}
                  id={field.name}
                  aria-invalid={fieldState.invalid}
                />
                {fieldState.invalid ? (
                  <FieldError errors={[fieldState.error]} />
                ) : null}
              </Field>
            )}
          />
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setOpen(false);
              }}
            >
              Anuluj
            </Button>
            <Button type="submit" disabled={form.formState.isSubmitting}>
              Odeślij
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function ProjectClosingCard({
  projectId,
  editHref,
  reportDriveUrl,
  closing,
  canManage,
  canReview,
  canCreateTask,
}: {
  projectId: string;
  editHref: string;
  reportDriveUrl: string | null;
  closing: ProjectClosingView;
  canManage: boolean;
  canReview: boolean;
  /** The repository for report tasks is configured. */
  canCreateTask: boolean;
}) {
  const { pending, run } = useAction();
  const awaitingReview = closing.submitted !== null && closing.review === null;
  const accepted = closing.review === "accepted";
  const editable = canManage && closing.submitted === null;
  const ready =
    closing.documentCreated !== null &&
    reportDriveUrl !== null &&
    closing.reportFilled !== null;

  function toggle(step: "document" | "report", mark: StepMark) {
    return editable ? (
      <Button
        type="button"
        variant={mark === null ? "outline" : "ghost"}
        size="sm"
        disabled={pending || (step === "report" && reportDriveUrl === null)}
        onClick={() => {
          run(async () =>
            setProjectClosingStep(projectId, step, mark === null),
          );
        }}
      >
        {mark === null ? "Oznacz jako zrobione" : "Cofnij"}
      </Button>
    ) : null;
  }

  return (
    <Card size="sm">
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle>Zakończenie projektu</CardTitle>
          <Badge variant={accepted ? "default" : "outline"}>
            {accepted
              ? "Sprawozdanie przyjęte"
              : awaitingReview
                ? "Czeka na zarząd"
                : closing.review === "returned"
                  ? "Do poprawy"
                  : "W toku"}
          </Badge>
        </div>
      </CardHeader>
      <CardContent className="space-y-3">
        {closing.review === "returned" ? (
          <Alert variant="warning">
            <Undo2 />
            <AlertDescription className="break-words whitespace-pre-line">
              {`Zarząd odesłał sprawozdanie (${closing.reviewed ?? ""}): ${closing.reviewComment ?? ""}`}
            </AlertDescription>
          </Alert>
        ) : null}
        <ol className="space-y-2">
          <Step
            number={1}
            title="Utwórz dokument w katalogu projektu na Dysku"
            done={closing.documentCreated !== null}
            mark={closing.documentCreated}
          >
            {toggle("document", closing.documentCreated)}
          </Step>
          <Step
            number={2}
            title="Wklej link do dokumentu w HRowniku"
            done={reportDriveUrl !== null}
          >
            {canManage && (canReview || closing.submitted === null) ? (
              <Button asChild variant="ghost" size="sm">
                <Link href={editHref} transitionTypes={["nav-forward"]}>
                  {reportDriveUrl === null ? "Wklej link" : "Zmień link"}
                </Link>
              </Button>
            ) : null}
          </Step>
          <Step
            number={3}
            title="Uzupełnij sprawozdanie"
            done={closing.reportFilled !== null}
            mark={closing.reportFilled}
          >
            {toggle("report", closing.reportFilled)}
          </Step>
          <Step
            number={4}
            title="Przekaż do akceptacji zarządu"
            done={closing.submitted !== null}
            mark={closing.submitted}
          >
            {editable ? (
              <Button
                type="button"
                size="sm"
                disabled={pending || !ready}
                onClick={() => {
                  run(async () => submitReport(projectId));
                }}
              >
                <Send aria-hidden="true" data-icon="inline-start" />
                Przekaż zarządowi
              </Button>
            ) : null}
          </Step>
        </ol>
        {accepted ? (
          <p className="text-muted-foreground text-sm">
            Przyjęte: {closing.reviewed}
            {closing.reviewComment === null
              ? null
              : `. ${closing.reviewComment}`}
          </p>
        ) : null}
        {canReview && awaitingReview ? (
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              disabled={pending}
              onClick={() => {
                run(async () =>
                  reviewReport(projectId, {
                    decision: "accepted",
                    comment: "",
                  }),
                );
              }}
            >
              <Check aria-hidden="true" data-icon="inline-start" />
              Przyjmij sprawozdanie
            </Button>
            <ReturnDialog projectId={projectId} />
          </div>
        ) : null}
        {canManage && closing.githubNotice !== null ? (
          <Alert variant="warning">
            <AlertDescription>{closing.githubNotice}</AlertDescription>
          </Alert>
        ) : null}
        <div className="flex flex-wrap items-center gap-2">
          {closing.githubIssueUrl === null ? (
            canManage && canCreateTask && !accepted ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={pending}
                onClick={() => {
                  run(async () => createProjectReportTask(projectId));
                }}
              >
                Utwórz zadanie na GitHubie
              </Button>
            ) : null
          ) : (
            <Button asChild variant="link" size="sm" className="px-0">
              <a href={closing.githubIssueUrl} target="_blank" rel="noreferrer">
                <ExternalLink aria-hidden="true" data-icon="inline-start" />
                Zadanie na GitHubie
              </a>
            </Button>
          )}
          {canManage &&
          accepted &&
          closing.githubIssueUrl !== null &&
          !closing.githubIssueClosed ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={pending}
              onClick={() => {
                run(async () => closeProjectReportTask(projectId));
              }}
            >
              Zamknij zadanie
            </Button>
          ) : null}
        </div>
      </CardContent>
    </Card>
  );
}
