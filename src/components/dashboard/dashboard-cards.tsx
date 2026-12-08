import type { LucideIcon } from "lucide-react";
import { ArrowRight } from "lucide-react";
import Link from "next/link";

import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { cn } from "@/lib/utils";

interface DashboardCardItem {
  href: string;
  label: string;
  icon: LucideIcon;
  summary?: { value: number | string; description: string };
}

const numberFormat = new Intl.NumberFormat("pl-PL");

export function DashboardCards({
  cards,
  attention = [],
}: {
  cards: DashboardCardItem[];
  attention?: DashboardCardItem[];
}) {
  const overview = cards.filter(({ summary }) => summary !== undefined);
  const settings = cards.filter(({ summary }) => summary === undefined);

  return (
    <div className="@container/dashboard space-y-6">
      {attention.length > 0 ? (
        <nav
          aria-label="Wymaga uwagi"
          className="grid gap-4 @lg/dashboard:grid-cols-2 @5xl/dashboard:grid-cols-4"
        >
          {attention.map((item) => (
            <DashboardCard key={item.href} {...item} />
          ))}
        </nav>
      ) : null}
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
    </div>
  );
}

function DashboardCard({
  href,
  label,
  icon: Icon,
  summary,
}: DashboardCardItem) {
  const hasSummary = summary !== undefined;

  return (
    <Link
      href={href}
      className={cn(
        "group block min-w-0 rounded-2xl focus-visible:outline-none",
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
          <CardContent className="relative mt-auto space-y-2">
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
    </Link>
  );
}
