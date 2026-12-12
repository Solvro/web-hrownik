"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { toast } from "sonner";

/** Upcoming destinations show feedback without navigating to an unavailable page. */
export function DashboardCardLink({
  href,
  comingSoonMessage,
  children,
  className,
}: {
  href: string;
  comingSoonMessage?: string;
  children: ReactNode;
  className?: string;
}) {
  if (comingSoonMessage !== undefined) {
    return (
      <button
        type="button"
        className={className}
        onClick={() => {
          toast.info(comingSoonMessage);
        }}
      >
        {children}
      </button>
    );
  }

  return (
    <Link href={href} className={className}>
      {children}
    </Link>
  );
}
