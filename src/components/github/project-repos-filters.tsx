"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";

import { ListFilters } from "@/components/list-filters";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

const pageSizeOptions = [10, 25, 50, 100] as const;
const defaultPageSize = 25;

export function ProjectReposFilters({
  projectOptions,
  canSeeAccess,
}: {
  projectOptions: { value: string; label: string }[];
  canSeeAccess: boolean;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParameters = useSearchParams();
  const [query, setQuery] = useState(searchParameters.get("q") ?? "");
  const [projectFilter, setProjectFilter] = useState<string>(
    searchParameters.get("project") ?? "all",
  );
  const [show, setShow] = useState(
    searchParameters.get("show") ?? "without-team",
  );
  const [pageSize, setPageSize] = useState<number>(() => {
    const fromUrl = Number(searchParameters.get("pageSize"));
    return Number.isFinite(fromUrl) && fromUrl > 0 ? fromUrl : defaultPageSize;
  });

  function updateUrl(updates: Record<string, string | number>) {
    const parameters = new URLSearchParams(searchParameters.toString());
    for (const [key, value] of Object.entries(updates)) {
      const stringValue = String(value);
      const isDefault =
        (key === "q" && stringValue === "") ||
        (key === "project" && stringValue === "all") ||
        (key === "show" && stringValue === "without-team") ||
        (key === "page" && stringValue === "1") ||
        (key === "pageSize" && stringValue === String(defaultPageSize));
      if (isDefault) {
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

  return (
    <div className="flex flex-col gap-2">
      <ListFilters
        pageSizeControl={
          <Select
            value={String(pageSize)}
            onValueChange={(value) => {
              setPageSize(Number(value));
              updateUrl({ pageSize: value, page: 1 });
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
        query={query}
        onQueryChange={(value) => {
          setQuery(value);
          updateUrl({ q: value, page: 1 });
        }}
        queryPlaceholder="Szukaj po nazwie repozytorium lub projektu…"
        selects={[
          {
            value: show,
            onValueChange: (value) => {
              setShow(value);
              updateUrl({ show: value, page: 1 });
            },
            placeholder: "Widok",
            options: [
              { value: "without-team", label: "Bez zespołu" },
              { value: "all", label: "Wszystkie repozytoria" },
              ...(canSeeAccess
                ? [{ value: "mismatch", label: "Z rozbieżnościami" }]
                : []),
            ],
          },
          {
            value: projectFilter,
            onValueChange: (value) => {
              setProjectFilter(value);
              updateUrl({ project: value, page: 1 });
            },
            placeholder: "Projekt",
            options: [
              { value: "all", label: "Wszystkie projekty" },
              ...projectOptions,
            ],
          },
        ]}
      ></ListFilters>
    </div>
  );
}
