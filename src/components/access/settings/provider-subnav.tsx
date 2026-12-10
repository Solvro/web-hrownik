"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

import { cn } from "@/lib/utils";

export interface ProviderSubnavItem {
  href: string;
  label: string;
}

/** Tabs of a platform's settings (`/settings/discord/*`). */
export function ProviderSubnav({ items }: { items: ProviderSubnavItem[] }) {
  const pathname = usePathname();
  const [overview] = items;
  return (
    <nav className="flex flex-wrap gap-1 border-b pb-2">
      {items.map((item) => {
        const active =
          item.href === overview.href
            ? pathname === item.href
            : pathname.startsWith(item.href);
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={active ? "page" : undefined}
            className={cn(
              "rounded-md px-3 py-1.5 text-sm transition-colors",
              active
                ? "bg-accent text-accent-foreground font-medium"
                : "text-muted-foreground hover:bg-accent/50",
            )}
          >
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}
