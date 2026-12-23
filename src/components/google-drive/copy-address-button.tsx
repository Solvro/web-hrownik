"use client";

import { Copy } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";

export function CopyAddressButton({ address }: { address: string }) {
  async function copy() {
    try {
      await navigator.clipboard.writeText(address);
      toast.success("Skopiowano adres");
    } catch {
      toast.error("Nie udało się skopiować adresu", {
        description: "Zaznacz adres i skopiuj go ręcznie.",
      });
    }
  }

  return (
    <Button
      type="button"
      size="sm"
      variant="outline"
      onClick={() => void copy()}
    >
      <Copy aria-hidden="true" data-icon="inline-start" />
      Kopiuj
    </Button>
  );
}
