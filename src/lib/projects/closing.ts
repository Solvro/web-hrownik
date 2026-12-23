import { eq } from "drizzle-orm";

import { db } from "@/db";
import type { Transaction } from "@/db";
import { project, projectClosing } from "@/db/schema/projects";
import type { Actor } from "@/lib/actor";
import { assertActorCan } from "@/lib/actor";
import { OperationError } from "@/lib/operation-error";
import type { ReportReviewValues } from "@/lib/schemas/projects";
import { reportReviewSchema } from "@/lib/schemas/projects";

import { assertCanManageProject } from "./authorize";
import { startClosing } from "./mutations";
import { closeReportTask, createReportTask } from "./report-task";
import type { ReportTaskOutcome } from "./report-task";

/** The two steps a leader ticks off by hand. */
export type ClosingStep = "document" | "report";

export type ProjectClosing = typeof projectClosing.$inferSelect;

/**
 * Runs a change on a completed project's closing procedure. The project row
 * is locked, so two changes can't both pass the same check.
 */
async function withCompletedProject<T>(
  projectId: string,
  change: (
    tx: Transaction,
    state: {
      reportDriveUrl: string | null;
      closing: ProjectClosing | undefined;
    },
  ) => T | Promise<T>,
): Promise<T> {
  return db.transaction(async (tx) => {
    const rows = await tx
      .select({
        status: project.status,
        reportDriveUrl: project.reportDriveUrl,
      })
      .from(project)
      .where(eq(project.id, projectId))
      .for("update");
    const projectRow = rows.at(0);
    if (projectRow === undefined) {
      throw new OperationError("not_found", "Nie znaleziono projektu.");
    }
    if (projectRow.status !== "completed") {
      throw new OperationError("conflict", "Ten projekt nie jest zakończony.");
    }
    const closing = await tx.query.projectClosing.findFirst({
      where: eq(projectClosing.projectId, projectId),
    });
    return change(tx, {
      reportDriveUrl: projectRow.reportDriveUrl,
      closing,
    });
  });
}

function requireStarted(closing: ProjectClosing | undefined): ProjectClosing {
  if (closing === undefined) {
    throw new OperationError(
      "conflict",
      "Procedura zakończenia nie została rozpoczęta.",
    );
  }
  return closing;
}

/** Steps can't change while the board has the report, or after accepting it. */
function assertEditable(closing: ProjectClosing): void {
  if (closing.submittedAt !== null) {
    throw new OperationError(
      "conflict",
      "Sprawozdanie zostało już przekazane zarządowi.",
    );
  }
}

async function update(
  tx: Transaction,
  projectId: string,
  values: Partial<ProjectClosing>,
): Promise<void> {
  await tx
    .update(projectClosing)
    .set(values)
    .where(eq(projectClosing.projectId, projectId));
}

/** For projects completed before the procedure existed. */
export async function startProjectClosing(
  actor: Actor,
  projectId: string,
): Promise<void> {
  assertCanManageProject(actor, projectId);
  await withCompletedProject(projectId, async (tx) =>
    startClosing(tx, projectId),
  );
}

export async function setClosingStep(
  actor: Actor,
  projectId: string,
  step: ClosingStep,
  done: boolean,
): Promise<void> {
  assertCanManageProject(actor, projectId);
  await withCompletedProject(projectId, async (tx, state) => {
    assertEditable(requireStarted(state.closing));
    const at = done ? new Date() : null;
    const by = done ? actor.permissions.memberId : null;
    if (step === "document") {
      await update(tx, projectId, {
        documentCreatedAt: at,
        documentCreatedById: by,
      });
      return;
    }
    if (done && state.reportDriveUrl === null) {
      throw new OperationError(
        "conflict",
        "Najpierw wklej link do sprawozdania.",
      );
    }
    await update(tx, projectId, { reportFilledAt: at, reportFilledById: by });
  });
}

export async function submitProjectReport(
  actor: Actor,
  projectId: string,
): Promise<void> {
  assertCanManageProject(actor, projectId);
  await withCompletedProject(projectId, async (tx, state) => {
    const closing = requireStarted(state.closing);
    assertEditable(closing);
    if (
      closing.documentCreatedAt === null ||
      state.reportDriveUrl === null ||
      closing.reportFilledAt === null
    ) {
      throw new OperationError("conflict", "Najpierw wykonaj trzy kroki.");
    }
    await update(tx, projectId, {
      submittedAt: new Date(),
      submittedById: actor.permissions.memberId,
      review: null,
      reviewedAt: null,
      reviewedById: null,
      reviewComment: null,
    });
  });
}

/** Board only. A returned report goes back to filling it in (step 3). */
export async function reviewProjectReport(
  actor: Actor,
  projectId: string,
  input: ReportReviewValues,
): Promise<void> {
  assertActorCan(
    actor,
    "projects",
    "write",
    "Tylko zarząd może oceniać sprawozdania.",
  );
  const { decision, comment } = reportReviewSchema.parse(input);
  await withCompletedProject(projectId, async (tx, state) => {
    const closing = requireStarted(state.closing);
    if (closing.submittedAt === null || closing.review !== null) {
      throw new OperationError(
        "conflict",
        "To sprawozdanie nie czeka na ocenę.",
      );
    }
    if (decision === "accepted" && state.reportDriveUrl === null) {
      throw new OperationError("conflict", "Brakuje linku do sprawozdania.");
    }
    await update(tx, projectId, {
      review: decision,
      reviewedAt: new Date(),
      reviewedById: actor.permissions.memberId,
      reviewComment: comment === "" ? null : comment,
      ...(decision === "returned" && {
        reportFilledAt: null,
        reportFilledById: null,
        submittedAt: null,
        submittedById: null,
      }),
    });
  });
  if (decision === "accepted") {
    await closeReportTask(projectId);
  }
}

/** Why the button did nothing. A GitHub failure is shown on the page instead. */
const TASK_REFUSALS: Partial<Record<ReportTaskOutcome, string>> = {
  not_configured: "Tworzenie zadań na GitHubie nie jest skonfigurowane.",
  exists: "To zadanie już jest na GitHubie.",
  in_progress: "Zadanie właśnie powstaje. Odśwież stronę za chwilę.",
  accepted:
    "Sprawozdanie zostało już przyjęte, więc zadanie nie jest potrzebne.",
};

/** The explicit "create the task" button, also used to retry. */
export async function requestReportTask(
  actor: Actor,
  projectId: string,
): Promise<void> {
  assertCanManageProject(actor, projectId);
  await withCompletedProject(projectId, (_tx, state) =>
    requireStarted(state.closing),
  );
  const refusal = TASK_REFUSALS[await createReportTask(projectId)];
  if (refusal !== undefined) {
    throw new OperationError("conflict", refusal);
  }
}

export async function retryClosingReportTask(
  actor: Actor,
  projectId: string,
): Promise<void> {
  assertCanManageProject(actor, projectId);
  await closeReportTask(projectId);
}
