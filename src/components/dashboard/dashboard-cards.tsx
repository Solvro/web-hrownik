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

import styles from "./dashboard-cards.module.css";

interface DashboardCardItem {
  href: string;
  label: string;
  icon: LucideIcon;
  summary?: { value: number | string; description: string };
}

const numberFormat = new Intl.NumberFormat("pl-PL");

export function DashboardCards({ cards }: { cards: DashboardCardItem[] }) {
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
    </div>
  );
}

function DashboardCard({
  href,
  label,
  icon: Icon,
  summary,
}: DashboardCardItem) {
  return (
    <Link
      href={href}
      className={cn(
        "group block min-w-0 rounded-2xl focus-visible:outline-none",
        styles.link,
        summary !== undefined && styles.summary,
      )}
    >
      <Card
        size={summary === undefined ? "sm" : "default"}
        className={cn(
          "group-hover:bg-primary group-focus-visible:bg-primary group-hover:text-primary-foreground group-focus-visible:text-primary-foreground outline-muted-foreground group-hover:ring-primary group-focus-visible:ring-primary h-full group-focus-visible:outline-2 group-focus-visible:outline-offset-2",
          styles.surface,
        )}
      >
        <Icon
          aria-hidden="true"
          strokeWidth={1.4}
          className={cn(
            "opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100",
            styles.artwork,
          )}
        />
        <CardHeader className="relative flex items-center">
          <span
            className={cn(
              "bg-muted text-muted-foreground group-hover:bg-primary-foreground/15 group-focus-visible:bg-primary-foreground/15 group-hover:text-primary-foreground group-focus-visible:text-primary-foreground flex size-9 shrink-0 items-center justify-center rounded-lg motion-safe:group-hover:opacity-0 motion-safe:group-focus-visible:opacity-0",
              styles.badge,
            )}
          >
            <Icon aria-hidden="true" className="size-4" />
          </span>
          <CardTitle className={cn("min-w-0 wrap-anywhere", styles.title)}>
            {label}
          </CardTitle>
          <ArrowRight
            aria-hidden="true"
            className={cn(
              "text-muted-foreground group-hover:text-primary-foreground group-focus-visible:text-primary-foreground ml-auto size-4 shrink-0",
              styles.arrow,
            )}
          />
        </CardHeader>
        {summary === undefined ? null : (
          <CardContent className="relative mt-auto space-y-2">
            <p
              className={cn(
                "font-semibold tracking-tight wrap-anywhere",
                typeof summary.value === "number"
                  ? "text-5xl tabular-nums @2xl/dashboard:text-6xl"
                  : "text-3xl",
                styles.metric,
              )}
            >
              {typeof summary.value === "number"
                ? numberFormat.format(summary.value)
                : summary.value}
            </p>
            <CardDescription
              className={cn(
                "group-hover:text-primary-foreground group-focus-visible:text-primary-foreground",
                styles.description,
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
