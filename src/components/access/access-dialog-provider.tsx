"use client";
import { Check, X } from "lucide-react";
import { usePathname } from "next/navigation";
import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
} from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Spinner } from "@/components/ui/spinner";
import type { AccessDialogStore } from "@/lib/access/dialog-store";
import { createAccessDialogStore } from "@/lib/access/dialog-store";
import { showActionError } from "@/lib/show-action-error";

import {
  AccessDiffPanel,
  defaultApplyState,
  toApprovals,
} from "./access-diff-panel";
import { AccessResults } from "./access-results";

const AccessDialogContext = createContext<AccessDialogStore | null>(null);

export function useAccessDialog(): AccessDialogStore {
  const store = useContext(AccessDialogContext);
  if (store === null) {
    throw new Error("AccessDialogProvider is missing");
  }
  return store;
}

function AccessDialog({ store }: { store: AccessDialogStore }) {
  const state = useSyncExternalStore(
    store.subscribe,
    store.getState,
    () => null,
  );
  if (state === null) {
    return null;
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) {
          store.dismiss();
        }
      }}
    >
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>
            {state.phase === "results"
              ? "Wynik zmian na platformach"
              : (state.options.title ?? "Zmiany dostępów na platformach")}
          </DialogTitle>
          <DialogDescription>
            {state.phase === "results"
              ? state.description
              : "Ta zmiana wpływa na dostępy poza HRownikiem. Sprawdź, co się zmieni, zanim zapiszesz."}
          </DialogDescription>
        </DialogHeader>
        {state.phase === "results" ? (
          <AccessResults
            executions={state.executions}
            labels={state.labels}
            planned={state.planned}
            byMember={state.byMember}
          />
        ) : (
          <>
            {(state.preview.notes ?? []).map((note) => (
              <p key={note} className="text-muted-foreground text-sm">
                {note}
              </p>
            ))}
            <AccessDiffPanel
              preview={state.preview}
              apply={state.apply}
              disabled={state.phase === "committing"}
              onApplyChange={store.setApply}
              byMember={state.options.byMember}
            />
          </>
        )}
        <DialogFooter>
          {state.phase === "results" ? (
            <Button type="button" onClick={store.dismiss}>
              <Check aria-hidden="true" data-icon="inline-start" />
              Gotowe
            </Button>
          ) : (
            <>
              <Button
                type="button"
                variant="outline"
                disabled={state.phase === "committing"}
                onClick={store.dismiss}
              >
                <X aria-hidden="true" data-icon="inline-start" />
                Anuluj
              </Button>
              <Button
                type="button"
                variant={
                  state.options.destructive === true ? "destructive" : "default"
                }
                disabled={state.phase === "committing"}
                onClick={() =>
                  void store.confirm(toApprovals(state.preview, state.apply))
                }
              >
                {state.phase === "committing" ? (
                  <Spinner data-icon="inline-start" />
                ) : (
                  <Check aria-hidden="true" data-icon="inline-start" />
                )}
                {state.options.confirmLabel ?? "Zapisz"}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Holds the access dialog above the pages, so it stays open when a save
 * removes or replaces the component that opened it.
 */
export function AccessDialogProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const store = useMemo(
    () =>
      createAccessDialogStore({
        defaultApply: defaultApplyState,
        warn: (message) => {
          toast.warning(message);
        },
        showError: showActionError,
      }),
    [],
  );

  const pathname = usePathname();
  const previousPathname = useRef(pathname);
  useEffect(() => {
    if (previousPathname.current !== pathname) {
      previousPathname.current = pathname;
      store.navigated();
    }
  }, [pathname, store]);

  return (
    <AccessDialogContext value={store}>
      {children}
      <AccessDialog store={store} />
    </AccessDialogContext>
  );
}
