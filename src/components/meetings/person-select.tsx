"use client";

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

const NONE = "__none__";

/** A select of people; `allowEmpty` adds "no one" which stands for "". */
export function PersonSelect({
  id,
  people,
  value,
  onChange,
  allowEmpty = false,
  placeholder = "Wybierz osobę",
}: {
  id?: string;
  people: { id: string; fullName: string }[];
  value: string;
  onChange: (value: string) => void;
  allowEmpty?: boolean;
  placeholder?: string;
}) {
  return (
    <Select
      value={value === "" ? (allowEmpty ? NONE : "") : value}
      onValueChange={(next) => {
        onChange(next === NONE ? "" : next);
      }}
    >
      <SelectTrigger id={id} className="w-full">
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent>
        {allowEmpty ? <SelectItem value={NONE}>Nikt</SelectItem> : null}
        {people.map((person) => (
          <SelectItem key={person.id} value={person.id}>
            {person.fullName}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
