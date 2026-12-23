import { eq } from "drizzle-orm";
import { notFound } from "next/navigation";

import { ActivityTimeline } from "@/components/activity-timeline";
import {
  MemberActivityPagination,
  MemberActivityProjectFilter,
} from "@/components/members/member-activity-filters";
import { PageNavigation } from "@/components/page-navigation";
import { db } from "@/db";
import { member } from "@/db/schema/members";
import { fallbackActivityTitle } from "@/lib/integrations/github-activity";
import {
  getMemberActivityPage,
  getMemberActivityProjects,
} from "@/lib/members/activity";

export default async function MemberActivityPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ project?: string; page?: string }>;
}) {
  const { id } = await params;
  const { project: projectParameter, page: pageParameter } = await searchParams;

  const memberRow = await db.query.member.findFirst({
    where: eq(member.id, id),
    columns: { id: true, fullName: true },
  });
  if (memberRow === undefined) {
    notFound();
  }

  const projects = await getMemberActivityProjects(id);
  const projectId = projects.find((row) => row.id === projectParameter)?.id;
  const { events, total, page, pageCount, pageSize } =
    await getMemberActivityPage(id, {
      projectId,
      page: Number.parseInt(pageParameter ?? "1", 10) || 1,
    });

  return (
    <div className="max-w-2xl space-y-4">
      <PageNavigation
        items={[
          { href: "/members", label: "Członkowie" },
          { href: `/members/${memberRow.id}`, label: memberRow.fullName },
          { href: `/members/${memberRow.id}/activity`, label: "Aktywność" },
        ]}
      />
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <h1 className="text-2xl font-semibold">Aktywność</h1>
        {projects.length > 1 ? (
          <MemberActivityProjectFilter
            projects={projects}
            value={projectId ?? "all"}
          />
        ) : null}
      </div>
      <ActivityTimeline
        items={events.map((event) => ({
          id: event.id,
          type: event.type,
          url: event.url,
          occurredAt: event.occurredAt,
          title: event.title ?? fallbackActivityTitle(event),
          subtitle: `${event.project.name} · ${event.projectRepository.githubRepoFullName}`,
        }))}
      />
      {total > 0 ? (
        <MemberActivityPagination
          currentPage={page}
          pageCount={pageCount}
          pageSize={pageSize}
          total={total}
        />
      ) : null}
    </div>
  );
}
