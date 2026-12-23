"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";

import { ListPagination } from "@/components/list-pagination";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

const ALL = "all";

export function MemberActivityProjectFilter({
  projects,
  value,
}: {
  projects: { id: string; name: string }[];
  value: string;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParameters = useSearchParams();

  return (
    <Select
      value={value}
      onValueChange={(next) => {
        const parameters = new URLSearchParams(searchParameters.toString());
        parameters.delete("page");
        if (next === ALL) {
          parameters.delete("project");
        } else {
          parameters.set("project", next);
        }
        router.replace(
          parameters.size === 0
            ? pathname
            : `${pathname}?${parameters.toString()}`,
          { scroll: false },
        );
      }}
    >
      <SelectTrigger aria-label="Projekt" className="w-full sm:w-auto">
        <SelectValue placeholder="Projekt" />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={ALL}>Wszystkie projekty</SelectItem>
        {projects.map((projectRow) => (
          <SelectItem key={projectRow.id} value={projectRow.id}>
            {projectRow.name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

export function MemberActivityPagination({
  currentPage,
  pageCount,
  pageSize,
  total,
}: {
  currentPage: number;
  pageCount: number;
  pageSize: number;
  total: number;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParameters = useSearchParams();

  return (
    <ListPagination
      currentPage={currentPage}
      pageCount={pageCount}
      pageSize={pageSize}
      total={total}
      noun="zdarzenie"
      onPageChange={(page) => {
        const parameters = new URLSearchParams(searchParameters.toString());
        if (page <= 1) {
          parameters.delete("page");
        } else {
          parameters.set("page", String(page));
        }
        router.push(
          parameters.size === 0
            ? pathname
            : `${pathname}?${parameters.toString()}`,
          { scroll: true },
        );
      }}
    />
  );
}
