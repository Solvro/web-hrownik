import { ArrowRight, CircleCheck, TriangleAlert } from "lucide-react";
import type { ComponentProps, ComponentType, ReactNode } from "react";

import { DashboardCardLink } from "@/components/dashboard/dashboard-card-link";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import type { DashboardAccessGroup } from "@/lib/access/dashboard";
import { pluralPl } from "@/lib/access/dashboard";
import { cn } from "@/lib/utils";

export interface DashboardCardItem {
  href: string;
  label: string;
  comingSoonMessage?: string;
  /** A lucide icon or a platform icon from `social-icons`. */
  icon: ComponentType<ComponentProps<"svg">>;
  summary?: { value: number | string; description: ReactNode };
}

const numberFormat = new Intl.NumberFormat("pl-PL");

export function DashboardCards({
  cards,
  integrations = [],
}: {
  cards: DashboardCardItem[];
  integrations?: DashboardCardItem[];
}) {
  const overview = cards.filter(({ summary }) => summary !== undefined);
  const settings = cards.filter(({ summary }) => summary === undefined);

  return (
    <div className="@container/dashboard space-y-6">
      <nav
        aria-label="Przegląd koła"
        className={cn(
          "grid gap-4",
          overview.length === 3
            ? "@2xl/dashboard:grid-cols-3"
            : "@lg/dashboard:grid-cols-2 @5xl/dashboard:grid-cols-4",
        )}
      >
        {overview.map((item) => (
          <DashboardCard key={item.href} {...item} />
        ))}
      </nav>
      {settings.length > 0 ? (
        <nav
          aria-label="Administracja"
          className={cn(
            "grid gap-4",
            settings.length === 2 && "@lg/dashboard:grid-cols-2",
            settings.length === 3 && "@2xl/dashboard:grid-cols-3",
          )}
        >
          {settings.map((item) => (
            <DashboardCard key={item.href} {...item} />
          ))}
        </nav>
      ) : null}
      {integrations.length > 0 ? (
        <nav
          aria-label="Integracje"
          className={cn(
            "grid gap-4",
            integrations.length === 3
              ? "@2xl/dashboard:grid-cols-3"
              : "@lg/dashboard:grid-cols-2",
          )}
        >
          {integrations.map((item) => (
            <DashboardCard key={item.href} {...item} />
          ))}
        </nav>
      ) : null}
    </div>
  );
}

const VISIBLE_GROUPS = 3;

const statusIconClassName =
  "group-hover:text-primary-foreground group-focus-visible:text-primary-foreground size-4 shrink-0 motion-safe:transition-colors motion-safe:duration-320 motion-safe:ease-in-out";

/** Status of an integration card: a check mark, or the largest groups of discrepancies. */
export function IntegrationStatus({
  groups,
}: {
  groups: readonly DashboardAccessGroup[];
}) {
  if (groups.length === 0) {
    return (
      <span className="flex items-center gap-1.5">
        <CircleCheck
          aria-hidden="true"
          className={cn("text-success", statusIconClassName)}
        />
        Wszystko się zgadza
      </span>
    );
  }
  // Four lines would show as many as three plus "1 inna".
  const visible =
    groups.length > VISIBLE_GROUPS + 1
      ? groups.slice(0, VISIBLE_GROUPS)
      : groups;
  const hidden = groups
    .slice(visible.length)
    .reduce((sum, { count }) => sum + count, 0);
  const lines = [
    ...visible.map(({ label }) => label),
    ...(hidden === 0
      ? []
      : [
          `i ${pluralPl(hidden, {
            one: "inna",
            few: "inne",
            many: "innych",
          })}`,
        ]),
  ];
  return (
    <span className="flex flex-col gap-0.5">
      {lines.map((label, index) => (
        <span key={label} className="flex items-center gap-1.5">
          {index === 0 ? (
            <TriangleAlert
              aria-hidden="true"
              className={cn("text-warning", statusIconClassName)}
            />
          ) : (
            <span aria-hidden="true" className="size-4 shrink-0" />
          )}
          {label}
        </span>
      ))}
    </span>
  );
}

function DashboardCard({
  href,
  label,
  icon: Icon,
  summary,
  comingSoonMessage,
}: DashboardCardItem) {
  const hasSummary = summary !== undefined;

  return (
    <DashboardCardLink
      href={href}
      comingSoonMessage={comingSoonMessage}
      className={cn(
        "group block w-full min-w-0 rounded-2xl text-left focus-visible:outline-none",
        hasSummary
          ? "[--arrow-travel:10px] [--card-lift:4px]"
          : "[--arrow-travel:6px] [--card-lift:2px]",
      )}
    >
      <Card
        size={hasSummary ? "default" : "sm"}
        className={cn(
          "group-hover:bg-primary group-focus-visible:bg-primary group-hover:text-primary-foreground group-focus-visible:text-primary-foreground outline-muted-foreground group-hover:ring-primary group-focus-visible:ring-primary h-full group-focus-visible:outline-2 group-focus-visible:outline-offset-2",
          "relative isolate motion-safe:transition-[translate,scale,background-color,color,box-shadow] motion-safe:duration-[var(--card-lift-duration,360ms),120ms,320ms,320ms,320ms] motion-safe:ease-[var(--ease-out-soft),var(--ease-out-soft),ease-in-out,ease-in-out,ease-in-out]",
          "motion-safe:group-hover:-translate-y-(--card-lift) motion-safe:group-active:translate-y-0 motion-safe:group-active:scale-98 motion-safe:group-active:[--card-lift-duration:120ms]",
        )}
      >
        <Icon
          aria-hidden="true"
          strokeWidth={1.4}
          className={cn(
            "opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100",
            "pointer-events-none absolute -bottom-3 -z-10 h-auto text-[color:color-mix(in_oklab,var(--primary)_60%,black)]",
            "motion-safe:translate-x-[65%] motion-safe:scale-65 motion-safe:transition-[translate,scale,opacity] motion-safe:duration-[440ms,440ms,280ms] motion-safe:ease-[var(--ease-out-soft),var(--ease-out-soft),ease-out]",
            "motion-safe:group-hover:translate-x-0 motion-safe:group-hover:scale-100 motion-safe:group-focus-visible:translate-x-0 motion-safe:group-focus-visible:scale-100",
            hasSummary
              ? "end-[6%] w-[min(52%,9.5rem)]"
              : "end-[max(2rem,11%)] w-18",
          )}
        />
        <CardHeader className="relative flex items-center">
          <span
            className={cn(
              "bg-muted text-muted-foreground group-hover:bg-primary-foreground/15 group-focus-visible:bg-primary-foreground/15 group-hover:text-primary-foreground group-focus-visible:text-primary-foreground flex size-9 shrink-0 items-center justify-center rounded-lg motion-safe:group-hover:opacity-0 motion-safe:group-focus-visible:opacity-0",
              "motion-safe:transition-[opacity,background-color,color] motion-safe:duration-[280ms,320ms,320ms] motion-safe:ease-[ease-out,ease-in-out,ease-in-out]",
            )}
          >
            <Icon aria-hidden="true" className="size-4" />
          </span>
          <CardTitle className="motion-safe:ease-out-soft min-w-0 wrap-anywhere motion-safe:transition-[translate] motion-safe:duration-360 motion-safe:group-hover:-translate-x-11 motion-safe:group-focus-visible:-translate-x-11">
            {label}
          </CardTitle>
          <ArrowRight
            aria-hidden="true"
            className={cn(
              "text-muted-foreground group-hover:text-primary-foreground group-focus-visible:text-primary-foreground ml-auto size-4 shrink-0",
              "motion-safe:transition-[translate,color] motion-safe:duration-[360ms,320ms] motion-safe:ease-[var(--ease-out-soft),ease-in-out]",
              "motion-safe:group-hover:translate-x-(--arrow-travel) motion-safe:group-focus-visible:translate-x-(--arrow-travel)",
            )}
          />
        </CardHeader>
        {summary === undefined ? null : (
          <CardContent className="relative space-y-2">
            <p
              className={cn(
                "text-[2.5rem]/[1.1] font-semibold tracking-tight wrap-anywhere tabular-nums",
                "motion-safe:ease-out-soft origin-left motion-safe:transition-[scale] motion-safe:duration-360 motion-safe:group-hover:scale-85 motion-safe:group-focus-visible:scale-85",
              )}
            >
              {typeof summary.value === "number"
                ? numberFormat.format(summary.value)
                : summary.value}
            </p>
            <CardDescription
              className={cn(
                "group-hover:text-primary-foreground group-focus-visible:text-primary-foreground",
                "motion-safe:transition-colors motion-safe:duration-320 motion-safe:ease-in-out",
              )}
            >
              {summary.description}
            </CardDescription>
          </CardContent>
        )}
      </Card>
    </DashboardCardLink>
  );
}
