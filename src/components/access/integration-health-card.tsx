import { CircleCheck, CircleX } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { DISCREPANCY_KIND_LABELS } from "@/lib/access/describe";
import { getAccessProvider } from "@/lib/access/providers/registry";
import type { ProviderHealth } from "@/lib/access/providers/types";
import { getLastSuccessfulScan } from "@/lib/access/scan";
import type { AccessProviderKey } from "@/lib/access/types";
import { getVisibleDiscrepancyCounts } from "@/lib/access/views";
import type { MemberPermissions } from "@/lib/permissions";
import { can } from "@/lib/permissions";

import { ScanStatus } from "./scan-status";

const statusLabels: Record<ProviderHealth["status"], string> = {
  ok: "Działa",
  degraded: "Działa częściowo",
  error: "Błąd",
  unconfigured: "Nieskonfigurowana",
};

async function loadHealth(
  provider: NonNullable<ReturnType<typeof getAccessProvider>>,
): Promise<ProviderHealth> {
  try {
    return await provider.getHealth();
  } catch {
    return {
      status: "error",
      checks: [],
      warnings: ["Nie udało się sprawdzić połączenia z platformą."],
    };
  }
}

/**
 * Overview of one integration: configuration and credentials (with the
 * specific missing permissions), last scan with „Skanuj teraz" and open
 * discrepancies per type.
 */
export async function IntegrationHealthCard({
  provider: key,
  permissions,
}: {
  provider: AccessProviderKey;
  permissions: MemberPermissions;
}) {
  const provider = getAccessProvider(key);
  if (provider === null) {
    return null;
  }
  const [health, lastScan, counts] = await Promise.all([
    provider.isConfigured()
      ? loadHealth(provider)
      : Promise.resolve<ProviderHealth>({
          status: "unconfigured",
          checks: [],
          warnings: [],
        }),
    getLastSuccessfulScan(key),
    getVisibleDiscrepancyCounts(permissions, key),
  ]);

  return (
    <Card size="sm">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          {provider.label}
          <Badge variant={health.status === "ok" ? "secondary" : "destructive"}>
            {statusLabels[health.status]}
          </Badge>
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <ScanStatus
          provider={key}
          lastScanAt={lastScan?.finishedAt ?? null}
          canScan={
            provider.isConfigured() && can(permissions, "integrations", "write")
          }
        />
        {health.checks.length === 0 ? null : (
          <ul className="space-y-1 text-sm">
            {health.checks.map((check) => (
              <li key={check.key} className="flex items-start gap-2">
                {check.ok ? (
                  <CircleCheck className="mt-0.5 size-4 text-green-600" />
                ) : (
                  <CircleX className="text-destructive mt-0.5 size-4" />
                )}
                <span>
                  {check.label}
                  {check.detail === undefined ? null : (
                    <span className="text-muted-foreground">
                      {" "}
                      — {check.detail}
                    </span>
                  )}
                </span>
              </li>
            ))}
          </ul>
        )}
        {health.warnings.map((warning) => (
          <p
            key={warning}
            className="text-sm text-amber-700 dark:text-amber-400"
          >
            {warning}
          </p>
        ))}
        {counts === null ? null : (
          <div className="flex flex-wrap gap-2">
            <Badge variant={counts.total === 0 ? "secondary" : "destructive"}>
              Rozbieżności: {counts.total}
            </Badge>
            {Object.entries(counts.byKind).map(([kind, total]) => (
              <Badge key={kind} variant="outline">
                {
                  DISCREPANCY_KIND_LABELS[
                    kind as keyof typeof DISCREPANCY_KIND_LABELS
                  ]
                }
                : {total}
              </Badge>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
