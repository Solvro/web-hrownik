import { eq, inArray } from "drizzle-orm";

import {
  ProjectClosingCard,
  StartClosingButton,
} from "@/components/projects/project-closing-card";
import { db } from "@/db";
import { member } from "@/db/schema/members";
import { projectClosing } from "@/db/schema/projects";
import { isReportTaskConfigured } from "@/lib/projects/report-task";

/** The closing procedure of a completed project, when it has one. */
export async function ProjectClosingSection({
  project,
  canManage,
  canReview,
}: {
  project: { id: string; slug: string; reportDriveUrl: string | null };
  canManage: boolean;
  canReview: boolean;
}) {
  const closing = await db.query.projectClosing.findFirst({
    where: eq(projectClosing.projectId, project.id),
  });
  if (closing === undefined) {
    return canManage ? <StartClosingButton projectId={project.id} /> : null;
  }

  const ids = [
    closing.documentCreatedById,
    closing.reportFilledById,
    closing.submittedById,
    closing.reviewedById,
  ].filter((id) => id !== null);
  const people =
    ids.length === 0
      ? []
      : await db.query.member.findMany({
          where: inArray(member.id, ids),
          columns: { id: true, fullName: true },
        });
  const names = new Map(people.map((row) => [row.id, row.fullName]));
  function mark(at: Date | null, by: string | null): string | null {
    if (at === null) {
      return null;
    }
    const name = names.get(by ?? "") ?? "nieznana osoba";
    return `${name}, ${at.toLocaleDateString("pl-PL")}`;
  }

  return (
    <ProjectClosingCard
      projectId={project.id}
      editHref={`/projects/${project.slug}/edit`}
      reportDriveUrl={project.reportDriveUrl}
      canManage={canManage}
      canReview={canReview}
      canCreateTask={isReportTaskConfigured()}
      closing={{
        documentCreated: mark(
          closing.documentCreatedAt,
          closing.documentCreatedById,
        ),
        reportFilled: mark(closing.reportFilledAt, closing.reportFilledById),
        submitted: mark(closing.submittedAt, closing.submittedById),
        review: closing.review,
        reviewed: mark(closing.reviewedAt, closing.reviewedById),
        reviewComment: closing.reviewComment,
        githubIssueUrl: closing.githubIssueUrl,
        githubIssueClosed: closing.githubIssueClosedAt !== null,
        githubNotice: closing.githubNotice,
      }}
    />
  );
}
