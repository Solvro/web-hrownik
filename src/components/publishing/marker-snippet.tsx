"use client";

import { Check, Copy } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { showActionError } from "@/lib/show-action-error";

export function MarkerSnippet({ markers }: { markers: string }) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(markers);
      setCopied(true);
    } catch (error) {
      showActionError(error);
    }
  }

  return (
    <div className="bg-muted flex items-start gap-2 rounded-md border p-3">
      <pre className="min-w-0 flex-1 text-xs break-words whitespace-pre-wrap">
        {markers}
      </pre>
      <Button
        type="button"
        size="icon-sm"
        variant="ghost"
        aria-label="Kopiuj znaczniki"
        onClick={() => void copy()}
      >
        {copied ? <Check /> : <Copy />}
      </Button>
    </div>
  );
}
