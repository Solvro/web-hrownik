"use client";

import { ArrowLeft, LogOut } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  getUnsavedChangesPopAction,
  isUnsavedChangesSentinel,
  withUnsavedChangesSentinel,
} from "@/lib/unsaved-changes-history";

type PendingNavigation = { kind: "link"; href: string } | { kind: "back" };

function isPlainLeftClick(event: MouseEvent): boolean {
  return (
    event.button === 0 &&
    !event.metaKey &&
    !event.ctrlKey &&
    !event.shiftKey &&
    !event.altKey
  );
}

/**
 * Asks for confirmation before leaving a form with unsaved changes via an
 * in-app link or the browser back button. Closing or reloading the tab still
 * uses the browser's `beforeunload` prompt, which cannot be replaced.
 */
export function UnsavedChangesGuard({ when }: { when: boolean }) {
  const router = useRouter();
  const [pending, setPending] = useState<PendingNavigation | null>(null);
  const bypass = useRef(false);
  const armed = useRef(when);
  const hasSentinel = useRef(false);

  useEffect(() => {
    armed.current = when;
    // A guard can remount while the route stays the same (for example after
    // an error boundary, a layout update or returning to the sentinel entry).
    // Recognize our existing entry so a second same-URL entry is never added.
    if (isUnsavedChangesSentinel(history.state)) {
      hasSentinel.current = true;
    }
    if (!when) {
      return;
    }
    // A clean back may have skipped a stale sentinel while this component was
    // still mounted. A later edit starts a fresh guarded session.
    bypass.current = false;
    // A guarded back press traverses to this page's own history entry. With
    // "auto", the browser would jump to the scroll position saved when the
    // sentinel was pushed (usually the top of the form) before the dialog
    // opens. The mode is stored per entry and copied by pushState, so it must
    // be set before pushing the sentinel.
    const previousScrollRestoration = history.scrollRestoration;
    history.scrollRestoration = "manual";
    if (!hasSentinel.current) {
      // Sentinel entry so the first back press stays on this page. Pushed only
      // once: Next treats a pushState as navigation, so re-pushing when the
      // guard re-arms after a submit would cancel the action's redirect.
      history.pushState(
        withUnsavedChangesSentinel(history.state),
        "",
        window.location.href,
      );
      hasSentinel.current = true;
    }
    return () => {
      history.scrollRestoration = previousScrollRestoration;
    };
  }, [when]);

  useEffect(() => {
    function handleBeforeUnload(event: BeforeUnloadEvent) {
      if (armed.current) {
        event.preventDefault();
      }
    }

    function handleClick(event: MouseEvent) {
      if (
        !armed.current ||
        event.defaultPrevented ||
        !isPlainLeftClick(event)
      ) {
        return;
      }
      const link = (event.target as Element | null)?.closest("a[href]");
      if (link === null || !(link instanceof HTMLAnchorElement)) {
        return;
      }
      if (
        link.target !== "" ||
        link.hasAttribute("download") ||
        link.origin !== window.location.origin ||
        link.href === window.location.href
      ) {
        return;
      }
      // Runs in the capture phase, before Next's <Link> handler, which skips
      // navigation for prevented events.
      event.preventDefault();
      setPending({
        kind: "link",
        href: `${link.pathname}${link.search}${link.hash}`,
      });
    }

    function handlePopState() {
      if (bypass.current) {
        return;
      }
      const action = getUnsavedChangesPopAction(
        armed.current,
        hasSentinel.current,
        isUnsavedChangesSentinel(history.state),
      );
      if (action === "ignore") {
        return;
      }
      if (action === "skip-clean-sentinel") {
        // A successful save can make the form clean before its route
        // transition finishes. In that small window Cancel/router.back()
        // would otherwise consume only the same-URL sentinel and appear to
        // do nothing. Skip the original form entry as well.
        hasSentinel.current = false;
        bypass.current = true;
        history.go(-1);
        return;
      }
      // Undo the back step until the user decides.
      history.pushState(
        withUnsavedChangesSentinel(history.state),
        "",
        window.location.href,
      );
      hasSentinel.current = true;
      setPending({ kind: "back" });
    }

    window.addEventListener("beforeunload", handleBeforeUnload);
    document.addEventListener("click", handleClick, true);
    window.addEventListener("popstate", handlePopState);
    return () => {
      window.removeEventListener("beforeunload", handleBeforeUnload);
      document.removeEventListener("click", handleClick, true);
      window.removeEventListener("popstate", handlePopState);
    };
  }, []);

  function leave() {
    if (pending === null) {
      return;
    }
    bypass.current = true;
    setPending(null);
    hasSentinel.current = false;
    // Entries created from here on should restore scroll normally again.
    history.scrollRestoration = "auto";
    if (pending.kind === "link") {
      router.push(pending.href);
    } else {
      // Skip both the restored sentinel entry and this page's own entry.
      history.go(-2);
    }
  }

  return (
    <Dialog
      open={pending !== null}
      onOpenChange={(open) => {
        if (!open) {
          setPending(null);
        }
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Niezapisane zmiany</DialogTitle>
          <DialogDescription>
            Masz niezapisane zmiany. Jeśli opuścisz formularz, zostaną utracone.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              setPending(null);
            }}
          >
            <ArrowLeft aria-hidden="true" data-icon="inline-start" />
            Zostań
          </Button>
          <Button type="button" variant="destructive" onClick={leave}>
            <LogOut aria-hidden="true" data-icon="inline-start" />
            Opuść bez zapisywania
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
