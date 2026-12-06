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
      className="group outline-muted-foreground block min-w-0 rounded-2xl focus-visible:outline-2 focus-visible:outline-offset-2"
    >
      <Card
        size={summary === undefined ? "sm" : "default"}
        className="group-hover:ring-muted-foreground/50 h-full transition-shadow"
      >
        <CardHeader className="flex items-center">
          <span className="bg-muted text-muted-foreground flex size-9 shrink-0 items-center justify-center rounded-lg">
            <Icon aria-hidden="true" className="size-4" />
          </span>
          <CardTitle className="min-w-0 wrap-anywhere">{label}</CardTitle>
          <ArrowRight
            aria-hidden="true"
            className="text-muted-foreground ml-auto size-4 shrink-0"
          />
        </CardHeader>
        {summary === undefined ? null : (
          <CardContent className="space-y-1">
            <p className="text-3xl font-semibold tracking-tight wrap-anywhere tabular-nums">
              {typeof summary.value === "number"
                ? numberFormat.format(summary.value)
                : summary.value}
            </p>
            <CardDescription>{summary.description}</CardDescription>
          </CardContent>
        )}
      </Card>
    </Link>
  );
}
