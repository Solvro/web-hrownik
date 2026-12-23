"use client";

import { ArrowUpDown, Filter, Search } from "lucide-react";
import type { ReactNode } from "react";

import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";

export interface ListFilterSelect {
  value: string;
  onValueChange: (value: string) => void;
  placeholder: string;
  options: { value: string; label: string }[];
  className?: string;
  kind?: "filter" | "sort";
}

/**
 * Search box + filter pills in one wrapping row. Triggers size to their
 * current label so nothing gets cut off. Order: search, sort, page size,
 * domain filters, then any additional controls.
 */
export function ListFilters({
  query,
  onQueryChange,
  queryPlaceholder,
  selects,
  className,
  children,
  pageSizeControl,
}: {
  query: string;
  onQueryChange: (value: string) => void;
  queryPlaceholder: string;
  selects: ListFilterSelect[];
  className?: string;
  children?: ReactNode;
  pageSizeControl?: ReactNode;
}) {
  return (
    <div
      className={cn(
        "flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center",
        className,
      )}
    >
      <div className="relative min-w-0 sm:min-w-80 sm:flex-[1_1_20rem]">
        <Search className="text-muted-foreground pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2" />
        <Input
          type="search"
          value={query}
          onChange={(event) => {
            onQueryChange(event.target.value);
          }}
          placeholder={queryPlaceholder}
          title={queryPlaceholder}
          className="pl-10 [&::-webkit-search-cancel-button]:hidden"
        />
      </div>
      {selects
        .filter((select) => select.kind === "sort")
        .map((select) => (
          <FilterSelect key={select.placeholder} select={select} />
        ))}
      {pageSizeControl}
      {selects
        .filter((select) => select.kind !== "sort")
        .map((select) => (
          <FilterSelect key={select.placeholder} select={select} />
        ))}
      {children}
    </div>
  );
}

function FilterSelect({ select }: { select: ListFilterSelect }) {
  return (
    <Select value={select.value} onValueChange={select.onValueChange}>
      <SelectTrigger
        aria-label={select.placeholder}
        className={cn("w-full sm:w-auto", select.className)}
      >
        {select.kind === "sort" ? <ArrowUpDown /> : <Filter />}
        <SelectValue placeholder={select.placeholder} />
      </SelectTrigger>
      <SelectContent>
        {select.options.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
