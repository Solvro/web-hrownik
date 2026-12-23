"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useMemo, useState } from "react";

import { GitHubRepoLink } from "@/components/github-repo-link";
import { AssignRepoToTeam } from "@/components/github/assign-repo-to-team";
import { RepoAccessDetails } from "@/components/github/repo-access-details";
import { RepoStatusBadge } from "@/components/github/repo-status-badge";
import type { RepoGithubStatus } from "@/components/github/repo-status-badge";
import { ListPagination } from "@/components/list-pagination";
import { hasRepoIssue } from "@/lib/access/github-repo-issues";
import type { RepoAccess } from "@/lib/access/github-repo-view";

export interface ProjectRepoEntry {
  id: string;
  githubRepoFullName: string;
  githubStatus: RepoGithubStatus;
  projectId: string;
  projectName: string;
  projectSlug: string;
  /** HRownik teams assigned to the repository. */
  teamNames: string[];
  access: RepoAccess | null;
}

export interface ProjectTeamEntry {
  id: string;
  name: string;
}

const defaultPageSize = 25;

export function ProjectReposList({
  repos,
  teamsByProjectId,
  accessKnown,
  canSeeAccess,
}: {
  repos: ProjectRepoEntry[];
  teamsByProjectId: Record<string, ProjectTeamEntry[]>;
  accessKnown: boolean;
  canSeeAccess: boolean;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParameters = useSearchParams();
  const query = searchParameters.get("q") ?? "";
  const projectFilter = searchParameters.get("project") ?? "all";
  const show = searchParameters.get("show") ?? "without-team";
  const pageSize = (() => {
    const fromUrl = Number(searchParameters.get("pageSize"));
    return Number.isFinite(fromUrl) && fromUrl > 0 ? fromUrl : defaultPageSize;
  })();
  const [page, setPage] = useState(() =>
    Math.max(1, Number(searchParameters.get("page") ?? 1)),
  );

  function updateUrl(updates: Record<string, string | number>) {
    const parameters = new URLSearchParams(searchParameters.toString());
    for (const [key, value] of Object.entries(updates)) {
      const stringValue = String(value);
      if (key === "page" && stringValue === "1") {
        parameters.delete(key);
      } else {
        parameters.set(key, stringValue);
      }
    }
    router.replace(
      parameters.size === 0 ? pathname : `${pathname}?${parameters.toString()}`,
      { scroll: false },
    );
  }

  const filtered = useMemo(() => {
    const normalizedQuery = query.trim().toLowerCase();
    return repos.filter((repo) => {
      const matchesQuery =
        normalizedQuery === "" ||
        repo.githubRepoFullName.toLowerCase().includes(normalizedQuery) ||
        repo.projectName.toLowerCase().includes(normalizedQuery);
      const matchesProject =
        projectFilter === "all" || repo.projectId === projectFilter;
      const matchesView =
        show === "all" ||
        (show === "mismatch" && canSeeAccess
          ? hasRepoIssue(repo.access ?? undefined)
          : repo.teamNames.length === 0);
      return matchesQuery && matchesProject && matchesView;
    });
  }, [repos, query, projectFilter, show, canSeeAccess]);

  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const currentPage = Math.min(page, pageCount);
  const paginated = filtered.slice(
    (currentPage - 1) * pageSize,
    currentPage * pageSize,
  );

  return (
    <div className="flex flex-1 flex-col gap-3">
      <div className="flex-1">
        <ul className="divide-y rounded-md border text-sm">
          {paginated.map((repo) => (
            <li key={repo.id} className="space-y-2 p-2">
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
                  <Link
                    href={`/projects/${repo.projectSlug}`}
                    className="shrink-0 hover:underline"
                  >
                    {repo.projectName}
                  </Link>
                  <GitHubRepoLink fullName={repo.githubRepoFullName} />
                  <RepoStatusBadge status={repo.githubStatus} />
                </div>
                {repo.teamNames.length === 0 ? (
                  <AssignRepoToTeam
                    repoId={repo.id}
                    repoFullName={repo.githubRepoFullName}
                    projectId={repo.projectId}
                    projectName={repo.projectName}
                    teams={teamsByProjectId[repo.projectId] ?? []}
                  />
                ) : (
                  <span className="text-muted-foreground text-xs">
                    Zespoły w HRowniku: {repo.teamNames.join(", ")}
                  </span>
                )}
              </div>
              {repo.access === null ? null : (
                <RepoAccessDetails access={repo.access} known={accessKnown} />
              )}
            </li>
          ))}
          {paginated.length === 0 ? (
            <li className="text-muted-foreground p-2">Brak wyników.</li>
          ) : null}
        </ul>
      </div>

      <ListPagination
        currentPage={currentPage}
        pageCount={pageCount}
        pageSize={pageSize}
        total={filtered.length}
        noun="repozytorium"
        onPageChange={(nextPage) => {
          setPage(nextPage);
          updateUrl({ page: nextPage });
        }}
      />
    </div>
  );
}
