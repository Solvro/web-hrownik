"use client";

import Link from "next/link";

import { OperationIcon } from "@/components/access/operation-icon";
import {
  GoogleAddressDialog,
  UseProposedAddressButton,
} from "@/components/google-drive/google-address";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { MemberAccessBadge } from "@/lib/access/describe";
import {
  MEMBER_ACCESS_BADGE_LABELS,
  NO_ORG_RULE_MESSAGE,
  accessBadge,
  describeOperation,
  formatHandle,
  isDestructiveOperation,
} from "@/lib/access/describe";
import { memberHistoryHref } from "@/lib/access/history-filter";
import type { MemberAccessProvider } from "@/lib/access/views";

import { useApplyOperations } from "./use-apply-operations";

const badgeVariant: Record<
  MemberAccessBadge,
  "secondary" | "outline" | "destructive"
> = {
  granted: "secondary",
  invited: "outline",
  missing: "destructive",
  extra: "destructive",
  exception: "outline",
};

const linkSourceLabels = {
  oauth: "połączone przez członka",
  manual: "wpisane ręcznie",
  matched: "dopasowane automatycznie",
};

/**
 * „Dostępy" on the member profile: per platform the linked account and
 * every expected or held target with its state and reasons; suggested
 * fixes inline for people allowed to apply them.
 */
export function MemberAccessCard({
  providers,
  canAct,
  memberId,
  canReadHistory = false,
  canLink = false,
}: {
  providers: MemberAccessProvider[];
  canAct: boolean;
  memberId?: string;
  canReadHistory?: boolean;
  /** Whether the viewer may set the member's Google address (the board). */
  canLink?: boolean;
}) {
  const labels = {
    targets: Object.fromEntries(
      providers.flatMap((provider) =>
        provider.targets.map((target) => [
          `${target.target.provider}:${target.target.kind}:${target.target.id}`,
          target.label,
        ]),
      ),
    ),
  };
  const { apply, pending, dialog } = useApplyOperations(labels);
  if (providers.length === 0) {
    return null;
  }
  return (
    <Card size="sm">
      {dialog}
      <CardHeader>
        <CardTitle>Dostępy</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {providers.map((provider) => {
          // Without a Google address there is nothing to run yet.
          const fixes = provider.discrepancies.flatMap((discrepancy) =>
            provider.key === "google_drive" &&
            discrepancy.kind === "missing_identity"
              ? []
              : discrepancy.operations
                  .slice(0, 1)
                  .map((operation) => ({ key: discrepancy.key, operation })),
          );
          const proposed = provider.discrepancies
            .map(({ details }) => details?.proposedIdentity)
            .find((address) => typeof address === "string");
          return (
            <section key={provider.key} className="space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="font-medium">{provider.label}</h3>
                {provider.account === null ? (
                  <Badge variant="destructive">Brak powiązanego konta</Badge>
                ) : (
                  <Badge
                    variant="secondary"
                    className="h-auto max-w-full break-all whitespace-normal"
                  >
                    {provider.account.handle === null
                      ? provider.account.displayName
                      : formatHandle(provider.account.handle)}
                    {provider.account.linkSource === null
                      ? ""
                      : ` (${linkSourceLabels[provider.account.linkSource]})`}
                  </Badge>
                )}
                {canReadHistory && memberId !== undefined ? (
                  <Link
                    href={memberHistoryHref(provider.key, memberId)}
                    className="text-muted-foreground ml-auto text-xs hover:underline"
                  >
                    Historia operacji
                  </Link>
                ) : null}
              </div>
              <ul className="space-y-1 text-sm">
                {provider.targets.map((target) => {
                  const badge = accessBadge({
                    expected: target.expected !== null,
                    actual: target.actual?.state ?? null,
                    hasException: target.exception !== null,
                  });
                  return (
                    <li
                      key={`${target.target.kind}:${target.target.id}`}
                      className="flex flex-wrap items-center gap-2"
                    >
                      <Badge variant={badgeVariant[badge]}>
                        {MEMBER_ACCESS_BADGE_LABELS[badge]}
                      </Badge>
                      <span>{target.label}</span>
                      <span className="text-muted-foreground text-xs">
                        {target.exception === null
                          ? (target.expected?.reasons
                              .map(({ label }) => label)
                              .join(", ") ?? "żadna reguła tego nie przyznaje")
                          : `wyjątek: ${target.exception.reason}`}
                      </span>
                    </li>
                  );
                })}
                {provider.targets.length === 0 ? (
                  <li className="text-muted-foreground">Brak dostępów.</li>
                ) : null}
              </ul>
              {provider.discrepancies.some(({ operations }) =>
                operations.some(
                  ({ precondition }) => precondition === "no_org_rule",
                ),
              ) ? (
                <p className="text-destructive text-xs">
                  {NO_ORG_RULE_MESSAGE}
                </p>
              ) : null}
              {canAct && fixes.length > 0 ? (
                <div className="flex flex-wrap gap-1">
                  {fixes.map(({ key, operation }) => (
                    <Button
                      key={key}
                      type="button"
                      size="sm"
                      className="h-auto min-h-8 max-w-full shrink text-left whitespace-normal"
                      variant={
                        isDestructiveOperation(operation)
                          ? "destructive"
                          : "outline"
                      }
                      disabled={
                        pending || operation.precondition === "no_org_rule"
                      }
                      onClick={() => void apply([operation])}
                    >
                      <OperationIcon operation={operation} />
                      {describeOperation(operation, labels)}
                    </Button>
                  ))}
                </div>
              ) : null}
              {provider.key === "google_drive" &&
              canLink &&
              memberId !== undefined ? (
                <div className="flex flex-wrap gap-1">
                  {proposed === undefined ? null : (
                    <UseProposedAddressButton
                      memberId={memberId}
                      address={proposed}
                    />
                  )}
                  <GoogleAddressDialog
                    memberId={memberId}
                    address={provider.account?.handle ?? null}
                  />
                </div>
              ) : null}
            </section>
          );
        })}
      </CardContent>
    </Card>
  );
}
