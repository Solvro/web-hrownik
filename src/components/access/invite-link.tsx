"use client";

import { Check, Copy } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

/** A single-use invite link, shown once: it is never stored anywhere. */
export function InviteLink({ url }: { url: string }) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      toast.success("Skopiowano link zaproszenia");
    } catch {
      toast.error("Nie udało się skopiować", {
        description: "Zaznacz link i skopiuj go ręcznie.",
      });
    }
  }

  return (
    <div className="space-y-1">
      <div className="flex gap-2">
        <Input
          readOnly
          value={url}
          aria-label="Link zaproszenia"
          className="font-mono text-xs"
          onFocus={(event) => {
            event.target.select();
          }}
        />
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => void copy()}
        >
          {copied ? (
            <Check data-icon="inline-start" />
          ) : (
            <Copy data-icon="inline-start" />
          )}
          Kopiuj
        </Button>
      </div>
      <p className="text-muted-foreground text-xs">
        Link jest jednorazowy i nie zostanie pokazany ponownie. Przekaż go tej
        osobie.
      </p>
    </div>
  );
}
