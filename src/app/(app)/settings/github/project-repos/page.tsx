import { asc, inArray } from "drizzle-orm";
import { Suspense } from "react";

import {
  FiltersSkeleton,
  ProjectReposListSkeleton,
} from "@/components/github/github-skeletons";
import { ProjectReposFilters } from "@/components/github/project-repos-filters";
import type {
  ProjectRepoEntry,
  ProjectTeamEntry,
} from "@/components/github/project-repos-list";
import { ProjectReposList } from "@/components/github/project-repos-list";
import { db } from "@/db";
import { projectRepository } from "@/db/schema/github";
import { project, team } from "@/db/schema/projects";
import { loadRepoAccess } from "@/lib/access/github-repo-view";
import { getCurrentMember } from "@/lib/current-member";
import { isGithubConfigured } from "@/lib/integrations/github";
import { can, getMemberPermissions } from "@/lib/permissions";

export default async function ProjectReposPage() {
  const projects = await db.query.project.findMany({
    orderBy: asc(project.name),
    columns: { id: true, name: true },
  });
  const projectOptions = projects.map((p) => ({ value: p.id, label: p.name }));

  return (
    <div className="flex flex-1 flex-col gap-6">
      <h1 className="text-2xl font-semibold">Repozytoria projektów</h1>
      <Suspense fallback={<FiltersSkeleton width="w-36" hasFilter />}>
        <ProjectReposFiltersContent projectOptions={projectOptions} />
      </Suspense>
      <Suspense fallback={<ProjectReposListSkeleton />}>
        <ProjectReposContent />
      </Suspense>
    </div>
  );
}

async function viewerPermissions() {
  const currentMember = await getCurrentMember();
  return currentMember === null ? null : getMemberPermissions(currentMember.id);
}

/** Team permissions are platform data: `integrations:read` only. */
async function canSeeRepoAccess() {
  const permissions = await viewerPermissions();
  return (
    permissions !== null &&
    can(permissions, "integrations", "read") &&
    isGithubConfigured()
  );
}

async function ProjectReposFiltersContent({
  projectOptions,
}: {
  projectOptions: { value: string; label: string }[];
}) {
  return (
    <ProjectReposFilters
      projectOptions={projectOptions}
      canSeeAccess={await canSeeRepoAccess()}
    />
  );
}

async function ProjectReposContent() {
  const permissions = await viewerPermissions();
  if (permissions === null || !can(permissions, "projects", "write")) {
    return <p className="text-muted-foreground">Brak dostępu do GitHuba.</p>;
  }

  const linkedRepos = await db.query.projectRepository.findMany({
    orderBy: asc(projectRepository.githubRepoFullName),
    with: {
      teams: true,
      project: { columns: { id: true, name: true, slug: true } },
    },
  });

  const projectIds = [...new Set(linkedRepos.map((repo) => repo.projectId))];
  const [projectTeams, access] = await Promise.all([
    db.query.team.findMany({
      where: inArray(team.projectId, projectIds),
      orderBy: asc(team.name),
      columns: { id: true, name: true, projectId: true },
    }),
    (await canSeeRepoAccess()) ? loadRepoAccess() : null,
  ]);

  const teamsByProjectId: Record<string, ProjectTeamEntry[]> = {};
  for (const t of projectTeams) {
    (teamsByProjectId[t.projectId] ??= []).push({ id: t.id, name: t.name });
  }

  const repos: ProjectRepoEntry[] = linkedRepos.map((repo) => ({
    id: repo.id,
    githubRepoFullName: repo.githubRepoFullName,
    githubStatus: repo.githubStatus,
    projectId: repo.projectId,
    projectName: repo.project.name,
    projectSlug: repo.project.slug,
    teamNames: projectTeams
      .filter((t) => repo.teams.some(({ teamId }) => teamId === t.id))
      .map((t) => t.name),
    access: access?.repos[repo.githubRepoId] ?? null,
  }));

  return (
    <ProjectReposList
      repos={repos}
      teamsByProjectId={teamsByProjectId}
      accessKnown={access?.known ?? false}
      canSeeAccess={access !== null}
    />
  );
}
