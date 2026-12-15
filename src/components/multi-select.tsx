"use client";

import { ChevronsUpDown, X } from "lucide-react";
import { useId, useState } from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { declineNumeric } from "@/lib/polish";
import { cn } from "@/lib/utils";

export interface MultiSelectOption {
  value: string;
  label: string;
}

export function MultiSelect({
  disabled = false,
  options,
  value,
  onChange,
  placeholder = "Wybierz...",
  id,
  className,
  "aria-label": ariaLabel,
  "aria-invalid": ariaInvalid,
}: {
  disabled?: boolean;
  options: MultiSelectOption[];
  value: string[];
  onChange: (value: string[]) => void;
  placeholder?: string;
  id?: string;
  /** Extra classes for the trigger button. */
  className?: string;
  "aria-label"?: string;
  "aria-invalid"?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const listboxId = useId();
  const selected = options.filter((option) => value.includes(option.value));

  function toggle(optionValue: string) {
    if (disabled) {
      return;
    }
    onChange(
      value.includes(optionValue)
        ? value.filter((v) => v !== optionValue)
        : [...value, optionValue],
    );
  }

  return (
    <div className="space-y-1.5">
      {selected.length === 0 ? null : (
        <div className="flex flex-wrap gap-1">
          {selected.map((option) => (
            <Badge key={option.value} variant="secondary">
              {option.label}
              <button
                disabled={disabled}
                type="button"
                aria-label={`Usuń: ${option.label}`}
                onClick={() => {
                  toggle(option.value);
                }}
              >
                <X />
              </button>
            </Badge>
          ))}
        </div>
      )}
      <Popover
        open={disabled ? false : open}
        onOpenChange={(next) => {
          if (!next || !disabled) {
            setOpen(next);
          }
        }}
      >
        <PopoverTrigger asChild>
          <Button
            disabled={disabled}
            type="button"
            variant="outline"
            role="combobox"
            aria-expanded={open}
            aria-controls={listboxId}
            aria-label={ariaLabel}
            aria-invalid={ariaInvalid}
            id={id}
            className={cn("w-full justify-between font-normal", className)}
          >
            <span className="text-muted-foreground">
              {selected.length === 0
                ? placeholder
                : `Wybrano ${declineNumeric(selected.length, "element")}`}
            </span>
            <ChevronsUpDown className="text-muted-foreground opacity-60" />
          </Button>
        </PopoverTrigger>
        <PopoverContent
          id={listboxId}
          className="w-(--radix-popover-trigger-width) p-0"
        >
          <Command>
            <CommandInput placeholder="Szukaj..." />
            <CommandList>
              <CommandEmpty>Brak wyników.</CommandEmpty>
              <CommandGroup>
                {options.map((option) => (
                  <CommandItem
                    disabled={disabled}
                    key={option.value}
                    value={option.label}
                    onSelect={() => {
                      toggle(option.value);
                    }}
                    data-checked={value.includes(option.value)}
                  >
                    {option.label}
                  </CommandItem>
                ))}
              </CommandGroup>
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
    </div>
  );
}
