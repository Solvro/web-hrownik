"use client";

import { usePathname, useRouter } from "next/navigation";

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

/** Switches the budget year; the other filters belong to the old year and are dropped. */
export function YearSelect({
  years,
  value,
}: {
  years: number[];
  value: number;
}) {
  const router = useRouter();
  const pathname = usePathname();
  return (
    <Select
      value={String(value)}
      onValueChange={(year) => {
        router.push(`${pathname}?year=${year}`);
      }}
    >
      <SelectTrigger aria-label="Rok budżetowy" className="w-full sm:w-32">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {years.map((year) => (
          <SelectItem key={year} value={String(year)}>
            {year}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
