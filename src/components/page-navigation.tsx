"use client";

import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { Fragment, useEffect, useSyncExternalStore } from "react";

import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb";
import { Button } from "@/components/ui/button";
import type { NavigationCrumb } from "@/lib/navigation";
import {
  restoreNavigationHref,
  staticNavigation,
  withDashboard,
} from "@/lib/navigation";

const storagePrefix = "hrownik:navigation:";
const navigationEvent = "hrownik:navigation";

function subscribe(callback: () => void) {
  window.addEventListener(navigationEvent, callback);
  return () => {
    window.removeEventListener(navigationEvent, callback);
  };
}

function readReturnHref(pathname: string): string {
  try {
    return restoreNavigationHref(
      pathname,
      sessionStorage.getItem(`${storagePrefix}${pathname}`),
    );
  } catch {
    return pathname;
  }
}

function useReturnHref(pathname: string) {
  return useSyncExternalStore(
    subscribe,
    () => readReturnHref(pathname),
    () => pathname,
  );
}

function AncestorLink({ crumb }: { crumb: NavigationCrumb }) {
  const href = useReturnHref(crumb.href);
  return (
    <BreadcrumbLink asChild>
      <Link
        href={href}
        transitionTypes={["nav-back"]}
        className="[overflow-wrap:anywhere] break-words"
      >
        {crumb.label}
      </Link>
    </BreadcrumbLink>
  );
}

/** Explicit parent link, so direct entry and unsaved-form protection work too. */
function ParentLink({ parent }: { parent: NavigationCrumb }) {
  const href = useReturnHref(parent.href);
  return (
    <Button
      asChild
      variant="ghost"
      size="sm"
      className="max-w-full justify-start sm:max-w-64"
    >
      <Link href={href} transitionTypes={["nav-back"]}>
        <ArrowLeft aria-hidden="true" />
        <span className="truncate">Wróć do: {parent.label}</span>
      </Link>
    </Button>
  );
}

export function PageNavigation({ items }: { items: NavigationCrumb[] }) {
  const crumbs = withDashboard(items);
  const parent = crumbs.at(-2);
  return (
    <div className="mb-6 flex min-w-0 flex-col items-start gap-2 sm:flex-row sm:items-center sm:gap-3">
      {parent === undefined ? null : <ParentLink parent={parent} />}
      <Breadcrumb aria-label="Ścieżka nawigacji" className="max-w-full min-w-0">
        <BreadcrumbList className="gap-1.5 sm:gap-2.5">
          {crumbs.map((crumb, index) => (
            <Fragment key={crumb.href}>
              {index === 0 ? null : <BreadcrumbSeparator />}
              <BreadcrumbItem className="max-w-full min-w-0">
                {index === crumbs.length - 1 ? (
                  <BreadcrumbPage className="[overflow-wrap:anywhere] break-words">
                    {crumb.label}
                  </BreadcrumbPage>
                ) : (
                  <AncestorLink crumb={crumb} />
                )}
              </BreadcrumbItem>
            </Fragment>
          ))}
        </BreadcrumbList>
      </Breadcrumb>
    </div>
  );
}

/** Static pages are covered centrally; detail pages provide their resolved names. */
export function AppNavigation({
  canViewIntegrationOverview,
}: {
  canViewIntegrationOverview: boolean;
}) {
  const pathname = usePathname();
  const searchParameters = useSearchParams();
  useEffect(() => {
    // Keep filters and pagination for the parent return link within this tab.
    const keys = [
      "q",
      "sort",
      "page",
      "pageSize",
      "status",
      "visibility",
      "section",
      "role",
      "github",
      "access",
      "type",
      "category",
      "year",
      "project",
      "startDate",
      "endDate",
      "historia",
      "tag",
    ];
    const parameters = new URLSearchParams();
    for (const key of keys) {
      const value = searchParameters.get(key);
      if (value !== null) {
        parameters.set(key, value);
      }
    }
    try {
      sessionStorage.setItem(
        `${storagePrefix}${pathname}`,
        parameters.size === 0 ? pathname : `${pathname}?${parameters}`,
      );
      window.dispatchEvent(new Event(navigationEvent));
    } catch {
      /* Navigation still works when storage is disabled. */
    }
  }, [pathname, searchParameters]);
  const routeItems = staticNavigation[pathname];
  // Project leads can access discrepancies, but not the integration overview.
  const items =
    !canViewIntegrationOverview &&
    /^\/settings\/(?:github|discord|google-drive)\//.test(pathname)
      ? routeItems?.slice(1)
      : routeItems;
  return items === undefined ? null : <PageNavigation items={items} />;
}
