"use client";

import Link from "next/link";
import * as React from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { authClient } from "@/lib/auth-client";
import { cn } from "@/lib/utils";

/** Method ids written to the cookie by better-auth's `lastLoginMethod` plugin. */
export type LoginMethod = "keycloak" | "usos" | "email";

// Every successful login navigates away, so there is nothing to subscribe to.
function unsubscribe() {
  // nothing to clean up
}
const subscribe = () => unsubscribe;
const getSnapshot = () => authClient.getLastUsedLoginMethod();
const getServerSnapshot = () => null;

// The cookie only exists in the browser, so read it via useSyncExternalStore
// to keep the server render and hydration in agreement.
function useLastUsedLoginMethod() {
  return React.useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}

export function LoginMethodButton({
  method,
  href,
  children,
  ...props
}: Pick<
  React.ComponentProps<typeof Button>,
  "children" | "onClick" | "variant"
> & {
  method: LoginMethod;
  href?: string;
}) {
  const isLastUsed = useLastUsedLoginMethod() === method;
  const content = (
    <>
      <span className="min-w-0 whitespace-normal">{children}</span>
      {isLastUsed ? (
        <Badge className="pointer-events-none absolute -top-2.5 right-3">
          Ostatnio użyte
        </Badge>
      ) : null}
    </>
  );

  return (
    <Button
      asChild={href !== undefined}
      type={href === undefined ? "button" : undefined}
      data-last-used={isLastUsed || undefined}
      className={cn(
        "relative h-auto min-h-11 w-full px-4 py-3 text-center",
        isLastUsed && "ring-foreground/35 ring-1",
      )}
      {...props}
    >
      {href === undefined ? content : <Link href={href}>{content}</Link>}
    </Button>
  );
}
