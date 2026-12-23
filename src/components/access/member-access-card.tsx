"use client";

import Link from "next/link";

import { OperationIcon } from "@/components/access/operation-icon";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { MemberAccessBadge } from "@/lib/access/describe";
import {
  MEMBER_ACCESS_BADGE_LABELS,
  accessBadge,
  describeOperation,
  describePrecondition,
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
}: {
  providers: MemberAccessProvider[];
  canAct: boolean;
  memberId?: string;
  canReadHistory?: boolean;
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
        {providers.map((provider) => (
          <section key={provider.key} className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="font-medium">{provider.label}</h3>
              {provider.account === null ? (
                <Badge variant="destructive">Brak powiązanego konta</Badge>
              ) : (
                <Badge variant="secondary">
                  {provider.account.handle === null
                    ? provider.account.displayName
                    : `@${provider.account.handle}`}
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
                ({ precondition }) => precondition === "not_expected_in_org",
              ),
            ) ? (
              <p className="text-destructive text-xs">
                {describePrecondition("not_expected_in_org", {
                  provider: provider.key,
                  kind: "github_org",
                  id: "",
                })}
              </p>
            ) : null}
            {canAct &&
            provider.discrepancies.some(
              ({ operations }) => operations.length > 0,
            ) ? (
              <div className="flex flex-wrap gap-1">
                {provider.discrepancies.flatMap((discrepancy) =>
                  discrepancy.operations.slice(0, 1).map((operation) => (
                    <Button
                      key={discrepancy.key}
                      type="button"
                      size="sm"
                      variant={
                        isDestructiveOperation(operation)
                          ? "destructive"
                          : "outline"
                      }
                      disabled={
                        pending ||
                        operation.precondition === "not_expected_in_org"
                      }
                      onClick={() => void apply([operation])}
                    >
                      <OperationIcon operation={operation} />
                      {describeOperation(operation, labels)}
                    </Button>
                  )),
                )}
              </div>
            ) : null}
          </section>
        ))}
      </CardContent>
    </Card>
  );
}
