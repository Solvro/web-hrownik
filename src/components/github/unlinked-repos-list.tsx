"use client";

import { Plus } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useMemo, useState } from "react";

import { GitHubRepoLink } from "@/components/github-repo-link";
import { LinkRepoForm } from "@/components/github/link-repo-form";
import { ListPagination } from "@/components/list-pagination";

export interface ProjectOption {
  id: string;
  name: string;
}

export interface TeamOption {
  id: string;
  name: string;
  projectId: string;
}

const defaultPageSize = 25;

export function UnlinkedReposList({
  repos,
  projects,
  teams,
}: {
  repos: { id: number; fullName: string }[];
  projects: ProjectOption[];
  teams: TeamOption[];
}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParameters = useSearchParams();
  const query = searchParameters.get("q") ?? "";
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
    if (normalizedQuery === "") {
      return repos;
    }
    return repos.filter(({ fullName }) =>
      fullName.toLowerCase().includes(normalizedQuery),
    );
  }, [repos, query]);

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
          {paginated.map(({ id, fullName }) => (
            <li
              key={id}
              className="flex flex-col gap-2 p-2 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="flex min-w-0 items-center gap-2">
                <GitHubRepoLink fullName={fullName} />
                <Link
                  href={`/projects/new?repository=${String(id)}`}
                  className="hover:text-foreground text-muted-foreground flex shrink-0 items-center gap-0.5 text-xs transition-colors hover:underline"
                >
                  <Plus className="size-3" />
                  nowy projekt
                </Link>
              </div>
              <LinkRepoForm
                githubRepoId={String(id)}
                projects={projects}
                teams={teams}
              />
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
