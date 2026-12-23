"use client";

import { usePathname, useRouter } from "next/navigation";

import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

const CUSTOM = "custom";

export function ReportFilters({
  terms,
  term,
  startDate,
  endDate,
}: {
  terms: { id: string; name: string }[];
  /** A term id or "custom". */
  term: string;
  startDate: string;
  endDate: string;
}) {
  const router = useRouter();
  const pathname = usePathname();

  function go(next: { term: string; startDate: string; endDate: string }) {
    const parameters = new URLSearchParams({ term: next.term });
    if (next.term === CUSTOM) {
      if (next.startDate !== "") {
        parameters.set("startDate", next.startDate);
      }
      if (next.endDate !== "") {
        parameters.set("endDate", next.endDate);
      }
    }
    router.replace(`${pathname}?${parameters.toString()}`, { scroll: false });
  }

  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
      <Field className="sm:w-64">
        <FieldLabel htmlFor="report-term">Okres</FieldLabel>
        <Select
          value={term}
          onValueChange={(value) => {
            go({ term: value, startDate, endDate });
          }}
        >
          <SelectTrigger id="report-term" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {terms.map(({ id, name }) => (
              <SelectItem key={id} value={id}>
                {name}
              </SelectItem>
            ))}
            <SelectItem value={CUSTOM}>Własny okres</SelectItem>
          </SelectContent>
        </Select>
      </Field>
      {term === CUSTOM ? (
        <>
          <Field className="sm:w-44">
            <FieldLabel htmlFor="report-from">Od dnia</FieldLabel>
            <Input
              id="report-from"
              type="date"
              value={startDate}
              onChange={(event) => {
                go({ term, startDate: event.target.value, endDate });
              }}
            />
          </Field>
          <Field className="sm:w-44">
            <FieldLabel htmlFor="report-to">Do dnia</FieldLabel>
            <Input
              id="report-to"
              type="date"
              value={endDate}
              onChange={(event) => {
                go({ term, startDate, endDate: event.target.value });
              }}
            />
          </Field>
        </>
      ) : null}
    </div>
  );
}
