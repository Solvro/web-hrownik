"use client";

import { RefreshCw, TriangleAlert } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";

import { runScanNow } from "@/actions/access";
import { RelativeTime } from "@/components/relative-time";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { isScanStale } from "@/lib/access/describe";
import type { AccessProviderKey } from "@/lib/access/types";
import { showActionError } from "@/lib/show-action-error";

/** „stan z 12 min temu", „Skanuj teraz" and a warning once the state is a day old. */
export function ScanStatus({
  provider,
  lastScanAt,
  canScan,
}: {
  provider: AccessProviderKey;
  lastScanAt: Date | null;
  canScan: boolean;
}) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  // Fixed per render pass so server and client agree; refreshed after a scan.
  const [renderedAt] = useState(() => new Date()); // eslint-disable-line react/hook-use-state
  const stale = isScanStale(lastScanAt, renderedAt);

  async function scan() {
    setPending(true);
    try {
      await runScanNow(provider);
      toast.success("Stan dostępów został odświeżony");
      router.refresh();
    } catch (error) {
      showActionError(error);
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      {stale ? (
        <TriangleAlert className="size-4 text-amber-500" aria-hidden />
      ) : null}
      <span
        className={
          stale ? "text-amber-700 dark:text-amber-400" : "text-muted-foreground"
        }
      >
        {lastScanAt === null ? (
          "Jeszcze nie skanowano"
        ) : (
          <>
            Stan z <RelativeTime date={lastScanAt} />
          </>
        )}
        {stale && lastScanAt !== null ? " — może być nieaktualny" : null}
      </span>
      {canScan ? (
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={pending}
          onClick={() => void scan()}
        >
          {pending ? <Spinner /> : <RefreshCw data-icon="inline-start" />}
          Skanuj teraz
        </Button>
      ) : null}
    </div>
  );
}
