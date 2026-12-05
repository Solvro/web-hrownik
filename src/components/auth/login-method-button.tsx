"use client";

import * as React from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { authClient } from "@/lib/auth-client";
import { cn } from "@/lib/utils";

/** Method ids written to the cookie by better-auth's `lastLoginMethod` plugin. */
export type LoginMethod = "keycloak" | "usos";

// The cookie is only written by a full-page auth redirect, so there is nothing
// to subscribe to while the page is open.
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
  className,
  children,
  ...props
}: React.ComponentProps<typeof Button> & { method: LoginMethod }) {
  const isLastUsed = useLastUsedLoginMethod() === method;

  return (
    <div className="relative flex flex-col">
      <Button
        type="button"
        data-last-used={isLastUsed || undefined}
        className={cn(
          isLastUsed && "ring-primary ring-offset-card ring-2 ring-offset-2",
          className,
        )}
        {...props}
      >
        {children}
      </Button>
      {isLastUsed ? (
        <Badge className="pointer-events-none absolute -top-2.5 right-3">
          Ostatnio użyta
        </Badge>
      ) : null}
    </div>
  );
}
