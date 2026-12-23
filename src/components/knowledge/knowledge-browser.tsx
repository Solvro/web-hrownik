"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import type { ReactNode } from "react";

import { ListFilters } from "@/components/list-filters";
import { ListPagination } from "@/components/list-pagination";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";

const SEARCH_DELAY_MS = 250;

export function KnowledgeBrowser({
  query,
  sort,
  tag,
  project,
  page,
  pageCount,
  pageSize,
  pageSizeOptions,
  total,
  tags,
  projects,
  children,
}: {
  query: string;
  sort: string;
  tag: string;
  project: string;
  page: number;
  pageCount: number;
  pageSize: number;
  pageSizeOptions: readonly number[];
  total: number;
  tags: { slug: string; name: string }[];
  projects: { id: string; name: string }[];
  /** The result list, rendered on the server. */
  children: ReactNode;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParameters = useSearchParams();
  const [isPending, startTransition] = useTransition();
  const [text, setText] = useState(query);
  // Follows the address when it changes elsewhere (e.g. the sidebar link),
  // without overwriting what is being typed while a search is on its way.
  const [requested, setRequested] = useState(query);
  if (query !== requested && !isPending) {
    setRequested(query);
    setText(query);
  }
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(
    () => () => {
      clearTimeout(timer.current);
    },
    [],
  );

  function updateUrl(updates: Record<string, string>) {
    const parameters = new URLSearchParams(searchParameters.toString());
    for (const [key, value] of Object.entries(updates)) {
      const isDefault =
        value === "" ||
        value === "all" ||
        (key === "sort" && value === "updated") ||
        (key === "page" && value === "1");
      if (isDefault) {
        parameters.delete(key);
      } else {
        parameters.set(key, value);
      }
    }
    startTransition(() => {
      router.replace(
        parameters.size === 0 ? pathname : `${pathname}?${parameters}`,
        { scroll: false },
      );
    });
  }

  function select(key: string, value: string) {
    clearTimeout(timer.current);
    setRequested(text);
    updateUrl({ q: text, [key]: value, page: "1" });
  }

  return (
    <div className="flex flex-1 flex-col gap-4">
      <ListFilters
        query={text}
        onQueryChange={(value) => {
          setText(value);
          clearTimeout(timer.current);
          timer.current = setTimeout(() => {
            setRequested(value);
            updateUrl({ q: value, page: "1" });
          }, SEARCH_DELAY_MS);
        }}
        queryPlaceholder="Szukaj w tytułach i treści…"
        pageSizeControl={
          <Select
            value={String(pageSize)}
            onValueChange={(value) => {
              select("pageSize", value);
            }}
          >
            <SelectTrigger
              aria-label="Liczba wyników na stronę"
              className="w-full sm:w-auto"
            >
              <SelectValue placeholder="Na stronę" />
            </SelectTrigger>
            <SelectContent>
              {pageSizeOptions.map((option) => (
                <SelectItem key={option} value={String(option)}>
                  {option} / stronę
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        }
        selects={[
          {
            value: sort,
            onValueChange: (value) => {
              select("sort", value);
            },
            placeholder: "Sortowanie",
            kind: "sort",
            options: [
              { value: "updated", label: "ostatnio zmienione" },
              { value: "title", label: "tytuł A-Z" },
            ],
          },
          {
            value: tag === "" ? "all" : tag,
            onValueChange: (value) => {
              select("tag", value);
            },
            placeholder: "Tag",
            options: [
              { value: "all", label: "Wszystkie tagi" },
              ...tags.map((row) => ({ value: row.slug, label: row.name })),
            ],
          },
          {
            value: project === "" ? "all" : project,
            onValueChange: (value) => {
              select("project", value);
            },
            placeholder: "Projekt",
            options: [
              { value: "all", label: "Wszystkie projekty" },
              ...projects.map((row) => ({ value: row.id, label: row.name })),
            ],
          },
        ]}
      />
      <div className={cn("flex-1", isPending && "opacity-60")}>{children}</div>
      <ListPagination
        currentPage={page}
        pageCount={pageCount}
        pageSize={pageSize}
        total={total}
        noun="artykuł"
        onPageChange={(next) => {
          updateUrl({ page: String(next) });
        }}
      />
    </div>
  );
}
